"""Dependency-free local API for the Solar Intelligence pilot.

This mirrors the Node API routes so the project can run on a clean Python
installation while Node.js is not yet installed on the development machine.
It intentionally returns no solar predictions until reviewed observations are
available in data/processed/solar-assets.json.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import math
import os
import re
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

try:
    from model_inference import predict as predict_pv_image
    from model_inference import status as pv_model_status
except Exception as model_import_error:  # Keep the API usable before ML dependencies are installed.
    model_import_error_text = str(model_import_error)
    def pv_model_status():
        return {
            "status": "not_ready",
            "task": "photovoltaic panel segmentation",
            "model": "Small U-Net baseline",
            "checkpoint_exists": False,
            "dependencies_available": False,
            "load_error": model_import_error_text,
            "scope": "BDAPPV IGN training baseline; not Gauteng validated",
        }

    def predict_pv_image(_value, _threshold=0.5):
        raise RuntimeError(model_import_error_text)


PROJECT_ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = PROJECT_ROOT / ".env"
CATALOG_PATH = PROJECT_ROOT / "data" / "catalog" / "source-catalog.json"
IMAGERY_MANIFEST_PATH = PROJECT_ROOT / "data" / "catalog" / "imagery-manifest.json"
LABEL_MANIFEST_PATH = PROJECT_ROOT / "data" / "catalog" / "label-manifest.json"
ASSET_PATH = PROJECT_ROOT / "data" / "processed" / "solar-assets.json"
OPEN_BUILDINGS_DB_PATH = PROJECT_ROOT / "data" / "processed" / "open_buildings_gauteng.sqlite"
PUBLIC_BUILDINGS_PATH = PROJECT_ROOT / "data" / "processed" / "public-building-footprints.geojson"
PROCESSED_PATH = PROJECT_ROOT / "data" / "processed"
GOOGLE_SOLAR_ENDPOINT = "https://solar.googleapis.com/v1/buildingInsights:findClosest"
GOOGLE_DATA_LAYERS_ENDPOINT = "https://solar.googleapis.com/v1/dataLayers:get"
GOOGLE_GEOCODE_ENDPOINT = "https://maps.googleapis.com/maps/api/geocode/json"
WKT_POINT_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)")


def load_local_env():
    """Load private project settings without adding a dotenv dependency.

    Existing process environment variables win, so a deployment or launcher
    can still provide settings explicitly. The project .env file is ignored by
    Git and is intended for local development only.
    """
    if not ENV_PATH.exists():
        return
    try:
        lines = ENV_PATH.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        item = line.strip()
        if not item or item.startswith("#") or "=" not in item:
            continue
        name, value = item.split("=", 1)
        name = name.strip()
        value = value.strip().strip('"').strip("'")
        if name and name not in os.environ:
            os.environ[name] = value


load_local_env()


def read_json(path: Path, fallback):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return fallback


def load_catalog():
    return read_json(CATALOG_PATH, {"generated_at_utc": None, "sources": []})


def load_assets():
    payload = read_json(ASSET_PATH, [])
    return payload if isinstance(payload, list) else []


def load_records(path):
    payload = read_json(path, {})
    records = payload.get("records", []) if isinstance(payload, dict) else []
    return records if isinstance(records, list) else []


def data_readiness():
    imagery = load_records(IMAGERY_MANIFEST_PATH)
    labels = load_records(LABEL_MANIFEST_PATH)
    approved_imagery = [
        item for item in imagery
        if item.get("training_use") == "approved"
        and isinstance(item.get("resolution_cm"), (int, float))
        and item.get("resolution_cm") <= 25
    ]
    reviewed_labels = [
        item for item in labels
        if item.get("review_status") in {"human_reviewed", "verified"}
    ]
    blockers = []
    if not approved_imagery:
        blockers.append("licensed_high_resolution_imagery")
    if not reviewed_labels:
        blockers.append("reviewed_solar_labels")
    if len(reviewed_labels) < 100:
        blockers.append("minimum_label_batch")
    return {
        "status": "ready_for_annotation" if approved_imagery else "blocked_on_imagery_rights",
        "pilot": "Gauteng, South Africa",
        "imagery_records": len(imagery),
        "approved_high_resolution_imagery_records": len(approved_imagery),
        "label_records": len(labels),
        "reviewed_label_records": len(reviewed_labels),
        "target_reviewed_labels": 300,
        "blockers": blockers,
        "next_actions": [
            "Obtain written training and commercial-use rights for one Gauteng high-resolution imagery source.",
            "Create a small reviewed annotation batch with positive, negative and uncertain examples.",
            "Run a geographically separated baseline evaluation before publishing model results.",
        ],
        "public_result_policy": "Do not publish fabricated property probabilities or exact private residential records.",
    }


def building_summary():
    identifiers = set()
    files = []
    for path in sorted(PROCESSED_PATH.glob("*.geojson")):
        payload = read_json(path, {})
        features = payload.get("features", []) if isinstance(payload, dict) else []
        for index, feature in enumerate(features):
            properties = feature.get("properties", {}) if isinstance(feature, dict) else {}
            identifier = properties.get("building_id") or feature.get("id") or f"{path.name}:{index}"
            identifiers.add(identifier)
        files.append({
            "filename": path.name,
            "feature_count": len(features),
            "source_id": payload.get("metadata", {}).get("source_id", "unknown"),
        })
    return {"feature_count": len(identifiers), "files": files}


def wkt_polygon_to_coordinates(wkt):
    if not isinstance(wkt, str) or not wkt.startswith("POLYGON(("):
        return []
    body = wkt[len("POLYGON(("):-2]
    points = []
    for longitude, latitude in WKT_POINT_RE.findall(body):
        points.append([float(longitude), float(latitude)])
    return [points] if len(points) >= 3 else []


def public_buildings_nearby(latitude, longitude, radius_m):
    """Read the small public pilot extract used when the private DB is absent."""
    payload = read_json(PUBLIC_BUILDINGS_PATH, {})
    features = []
    latitude_delta = radius_m / 111_320
    longitude_delta = radius_m / (111_320 * max(math.cos(math.radians(latitude)), 0.2))
    for feature in payload.get("features", []) if isinstance(payload, dict) else []:
        coordinates = feature.get("geometry", {}).get("coordinates", [[]])[0]
        if not isinstance(coordinates, list) or len(coordinates) < 3:
            continue
        lons = [float(point[0]) for point in coordinates if isinstance(point, list) and len(point) >= 2]
        lats = [float(point[1]) for point in coordinates if isinstance(point, list) and len(point) >= 2]
        if not lons or not lats:
            continue
        if max(lats) < latitude - latitude_delta or min(lats) > latitude + latitude_delta:
            continue
        if max(lons) < longitude - longitude_delta or min(lons) > longitude + longitude_delta:
            continue
        features.append(feature)
        if len(features) >= 500:
            break
    return features


def open_buildings_nearby(query):
    try:
        latitude = coordinate(query, "lat", -90, 90)
        longitude = coordinate(query, "lng", -180, 180)
    except ValueError as error:
        return 400, {"status": "error", "message": str(error)}
    try:
        radius_m = float(query.get("radius_m", ["500"])[0])
    except (TypeError, ValueError):
        return 400, {"status": "error", "message": "radius_m must be a number."}
    radius_m = max(100.0, min(radius_m, 1500.0))
    latitude_delta = radius_m / 111_320
    longitude_delta = radius_m / (111_320 * max(math.cos(math.radians(latitude)), 0.2))
    features = []
    provider = "Google Open Buildings V3"
    if OPEN_BUILDINGS_DB_PATH.exists():
        with sqlite3.connect(OPEN_BUILDINGS_DB_PATH) as connection:
            rows = connection.execute(
                """
                SELECT b.id, b.latitude, b.longitude, b.area_m2, b.confidence,
                       b.geometry_wkt, b.full_plus_code, b.source_file
                FROM building_index AS idx
                JOIN buildings AS b ON b.id = idx.id
                WHERE idx.max_lat >= ? AND idx.min_lat <= ?
                  AND idx.max_lon >= ? AND idx.min_lon <= ?
                ORDER BY b.confidence DESC
                LIMIT 500
                """,
                (
                    latitude - latitude_delta,
                    latitude + latitude_delta,
                    longitude - longitude_delta,
                    longitude + longitude_delta,
                ),
            ).fetchall()
        for row in rows:
            coordinates = wkt_polygon_to_coordinates(row[5])
            if not coordinates:
                continue
            features.append({
                "type": "Feature",
                "id": f"open-buildings-{row[0]}",
                "properties": {
                    "building_id": row[0],
                    "area_m2": row[3],
                    "confidence": row[4],
                    "full_plus_code": row[6],
                    "source_file": row[7],
                },
                "geometry": {"type": "Polygon", "coordinates": coordinates},
            })
    if not features:
        features = public_buildings_nearby(latitude, longitude, radius_m)
        provider = "Google Open Buildings V3 · public Gauteng pilot extract"
    if not features:
        return 503, {
            "status": "not_ready",
            "message": "No public building footprint extract covers this location yet.",
            "source": "Google Open Buildings V3",
        }
    return 200, {
        "status": "ok",
        "provider": provider,
        "center": {"latitude": latitude, "longitude": longitude},
        "radius_m": radius_m,
        "feature_count": len(features),
        "features": features,
        "note": "Building footprints are location context only; they are not solar detections.",
        "attribution": "Google Open Buildings V3, CC BY 4.0.",
    }


def solar_demo(location: str, segment: str):
    catalog = load_catalog()
    assets = load_assets()
    requested_location = location.strip() or "Gauteng"
    matching = next(
        (
            asset
            for asset in assets
            if requested_location.lower()
            in str(asset.get("location_label", asset.get("municipality", ""))).lower()
        ),
        None,
    )
    if matching is None:
        return {
            "status": "no_data",
            "illustrative": False,
            "scope": "Gauteng pilot",
            "location": requested_location,
            "segment": segment,
            "probabilities": None,
            "estimates": None,
            "building_candidates": building_summary()["feature_count"],
            "evidence": [source.get("name") for source in catalog.get("sources", [])],
            "message": "No validated solar observation is available for this location yet.",
            "nextStep": "Ingest licensed imagery and verified labels before producing a property result.",
            "limitations": [
                "The public pilot does not fabricate property-level probabilities.",
                "A building footprint alone does not prove that solar equipment is installed.",
                "Battery and inverter values require load, phase and backup assumptions.",
            ],
        }
    return {
        "status": "ok",
        "illustrative": False,
        "scope": "Gauteng pilot",
        "location": requested_location,
        "municipality": matching.get("municipality", "Not available"),
        "area": matching.get("location_label", requested_location),
        "segment": segment,
        "probabilities": matching.get("probabilities"),
        "estimates": {
            "pvCapacity": matching.get("pv_capacity_range", "Not available"),
            "batteryScenario": "Requires load assumptions",
            "inverterScenario": "Requires load assumptions",
            "confidence": matching.get("confidence", "Not assessed"),
        },
        "evidence": matching.get("evidence", []),
        "limitations": [
            "Results are only published after provenance and review status are recorded.",
            "Battery and inverter ranges require load, phase and backup assumptions.",
        ],
    }


def number_or_default(value, fallback):
    try:
        number = float(value)
        return number if number >= 0 else fallback
    except (TypeError, ValueError):
        return fallback


def sizing_scenario(query):
    panel_count = round(number_or_default(query.get("panelCount", [0])[0], 0))
    panel_watts = number_or_default(query.get("panelWatts", [550])[0], 550)
    critical_load = number_or_default(query.get("criticalLoadKw", [0])[0], 0)
    autonomy = number_or_default(query.get("autonomyHours", [0])[0], 0)
    capacity = panel_count * panel_watts / 1000
    return {
        "status": "ok",
        "type": "engineering_scenario",
        "assumptions": {
            "panel_count": panel_count,
            "panel_watts": panel_watts,
            "critical_load_kw": critical_load,
            "autonomy_hours": autonomy,
            "dc_ac_ratio_range": "1.0-1.4",
            "annual_yield_range_kwh_per_kwp": "1400-1800",
        },
        "estimates": {
            "pv_capacity_kwp": round(capacity, 2),
            "inverter_range_kw": [round(capacity / 1.4, 2), round(capacity, 2)],
            "battery_scenario_kwh": round(critical_load * autonomy, 2),
            "annual_generation_range_kwh": [round(capacity * 1400), round(capacity * 1800)],
        },
        "warning": "This is an engineering scenario, not an identified equipment specification.",
    }


def google_api_key():
    """Read the key only at runtime; never commit or return it."""
    value = (os.environ.get("GOOGLE_SOLAR_API_KEY") or os.environ.get("GOOGLE_MAPS_API_KEY") or "").strip()
    if not value or value.startswith("replace-with-"):
        return ""
    return value


def google_status():
    configured = bool(google_api_key())
    return {
        "status": "configured" if configured else "not_configured",
        "provider": "Google Maps Platform",
        "services": ["Solar API building insights", "Geocoding API"],
        "key_loaded": configured,
        "live_only": True,
        "message": (
            "A server-side Google key is loaded. Results are live and are not stored."
            if configured
            else "Set GOOGLE_SOLAR_API_KEY in the API process to enable live Google lookups."
        ),
    }


def coordinate(query, name, minimum, maximum):
    raw = query.get(name, [None])[0]
    try:
        value = float(raw)
    except (TypeError, ValueError):
        raise ValueError(f"A valid {name} is required.") from None
    if not math.isfinite(value) or value < minimum or value > maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}.")
    return value


def google_request(endpoint, params):
    """Make a Google request without exposing the key in logs or responses."""
    key = google_api_key()
    if not key:
        return 503, {"status": "not_configured", "message": "Google API key is not configured on the server."}
    request_params = dict(params)
    request_params["key"] = key
    url = endpoint + "?" + urlencode(request_params)
    request = Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "Tshivhaivhai-Solar-Intelligence/0.1",
        },
    )
    try:
        with urlopen(request, timeout=20) as response:
            body = response.read().decode("utf-8")
            return response.status, json.loads(body)
    except HTTPError as error:
        try:
            payload = json.loads(error.read().decode("utf-8"))
        except (OSError, ValueError):
            payload = {"error": {"message": "Google returned an HTTP error."}}
        return error.code, payload
    except (URLError, TimeoutError):
        return 503, {"error": {"message": "Google could not be reached from the local API."}}
    except ValueError:
        return 502, {"error": {"message": "Google returned an invalid JSON response."}}


def google_geocode(query):
    address = (query.get("address", [""])[0] or "").strip()
    raw_latitude = (query.get("lat", [""])[0] or "").strip()
    raw_longitude = (query.get("lng", [""])[0] or "").strip()
    reverse = bool(raw_latitude or raw_longitude)
    if reverse:
        try:
            latitude = float(raw_latitude)
            longitude = float(raw_longitude)
        except (TypeError, ValueError):
            return 400, {"status": "error", "message": "Latitude and longitude must be valid numbers."}
        if not math.isfinite(latitude) or not -90 <= latitude <= 90 or not math.isfinite(longitude) or not -180 <= longitude <= 180:
            return 400, {"status": "error", "message": "Latitude or longitude is outside its valid range."}
        request_params = {"latlng": f"{latitude},{longitude}"}
        query_label = f"{latitude},{longitude}"
    else:
        if not address:
            return 400, {"status": "error", "message": "Enter an address or place name."}
        if len(address) > 200:
            return 400, {"status": "error", "message": "The address is too long."}
        request_params = {"address": address, "components": "country:ZA"}
        query_label = address
    status, payload = google_request(GOOGLE_GEOCODE_ENDPOINT, request_params)
    if status == 503 and payload.get("status") == "not_configured":
        return status, payload
    if status != 200:
        return 502, {
            "status": "upstream_error",
            "message": "Google Geocoding did not return a usable result.",
            "google_status_code": status,
        }
    results = []
    for item in payload.get("results", [])[:5]:
        location = item.get("geometry", {}).get("location", {})
        if "lat" not in location or "lng" not in location:
            continue
        results.append({
            "formatted_address": item.get("formatted_address"),
            "location": {"latitude": location["lat"], "longitude": location["lng"]},
            "place_id": item.get("place_id"),
            "types": item.get("types", []),
        })
    if not results:
        return 404, {
            "status": "no_results",
            "message": "Google could not find a usable South African address for that point.",
            "query": query_label,
        }
    return 200, {
        "status": "ok",
        "provider": "Google Geocoding API",
        "live_only": True,
        "query": query_label,
        "results": results,
        "attribution": "Address information provided by Google.",
    }


def google_building_insights(query):
    try:
        latitude = coordinate(query, "lat", -90, 90)
        longitude = coordinate(query, "lng", -180, 180)
    except ValueError as error:
        return 400, {"status": "error", "message": str(error)}
    quality = (query.get("quality", ["BASE"])[0] or "BASE").upper()
    if quality not in {"HIGH", "MEDIUM", "BASE"}:
        return 400, {"status": "error", "message": "quality must be HIGH, MEDIUM or BASE."}
    params = {
        "location.latitude": f"{latitude:.7f}",
        "location.longitude": f"{longitude:.7f}",
        "requiredQuality": quality,
    }
    if (query.get("detected_arrays", ["true"])[0] or "").lower() in {"1", "true", "yes"}:
        params["additionalInsights"] = "DETECTED_ARRAYS"
    status, payload = google_request(GOOGLE_SOLAR_ENDPOINT, params)
    if status == 503 and payload.get("status") == "not_configured":
        return status, payload
    if status == 404:
        return 404, {
            "status": "no_coverage",
            "provider": "Google Solar API",
            "location": {"latitude": latitude, "longitude": longitude},
            "message": "Google found no building with the requested imagery quality near these coordinates.",
            "live_only": True,
        }
    if status != 200:
        google_error = payload.get("error", {}) if isinstance(payload, dict) else {}
        return 502, {
            "status": "upstream_error",
            "provider": "Google Solar API",
            "message": "Google Solar API did not return building insights.",
            "google_status_code": status,
            "google_error_status": google_error.get("status"),
            "google_error_message": google_error.get("message"),
            "google_error_reason": (google_error.get("details") or [{}])[0].get("reason") if isinstance(google_error.get("details"), list) and google_error.get("details") else None,
            "hint": "Confirm Solar API is enabled, billing is active, and the key is restricted to Solar API.",
        }
    potential = payload.get("solarPotential", {})
    whole_roof = potential.get("wholeRoofStats", {})
    building_stats = potential.get("buildingStats", {})
    detected = payload.get("detectedArrays")
    detected_arrays_available = bool(isinstance(detected, dict) and detected.get("arrays"))
    return 200, {
        "status": "ok",
        "provider": "Google Solar API",
        "live_only": True,
        "location": payload.get("center") or {"latitude": latitude, "longitude": longitude},
        "building": {
            "reference": payload.get("name"),
            "postal_code": payload.get("postalCode"),
            "administrative_area": payload.get("administrativeArea"),
            "region_code": payload.get("regionCode"),
        },
        "imagery": {
            "quality": payload.get("imageryQuality"),
            "capture_date": payload.get("imageryDate"),
            "processed_date": payload.get("imageryProcessedDate"),
        },
        "solar_potential": {
            "max_array_panels": potential.get("maxArrayPanelsCount"),
            "panel_capacity_watts": potential.get("panelCapacityWatts"),
            "max_array_area_m2": potential.get("maxArrayAreaMeters2"),
            "max_sunshine_hours_per_year": potential.get("maxSunshineHoursPerYear"),
            "whole_roof_area_m2": whole_roof.get("areaMeters2"),
            "building_area_m2": building_stats.get("areaMeters2"),
            "roof_segment_count": len(potential.get("roofSegmentStats", [])),
            "planned_panel_count": len(potential.get("solarPanels", [])),
        },
        "detected_arrays": {
            "requested": "DETECTED_ARRAYS" in params.get("additionalInsights", ""),
            "available": detected_arrays_available,
            "data": detected,
        },
        "attribution": "Solar data provided by Google.",
        "policy": "Live assessment only. Do not scrape, bulk-download, store or use Google Maps Content as an open training dataset.",
    }


def google_fetch_binary(url):
    """Fetch a short-lived Google Solar API binary result without exposing the key."""
    key = google_api_key()
    if not key:
        return 503, b"", {"status": "not_configured", "message": "Google API key is not configured on the server."}
    separator = "&" if "?" in url else "?"
    request = Request(
        url + separator + urlencode({"key": key}),
        headers={
            "Accept": "image/tiff,application/octet-stream",
            "User-Agent": "Tshivhaivhai-Solar-Intelligence/0.1",
        },
    )
    try:
        with urlopen(request, timeout=30) as response:
            return response.status, response.read(), {}
    except HTTPError as error:
        try:
            payload = json.loads(error.read().decode("utf-8"))
        except (OSError, ValueError):
            payload = {"error": {"message": "Google returned an HTTP error while reading imagery."}}
        return error.code, b"", payload
    except (URLError, TimeoutError):
        return 503, b"", {"error": {"message": "Google imagery could not be reached from the local API."}}


def google_rgb_imagery(query):
    """Return a live RGB Solar API GeoTIFF as a temporary PNG map overlay.

    The GeoTIFF is kept in memory only. This route is intentionally separate
    from the training pipeline: live provider imagery must not silently become
    a stored open training dataset.
    """
    try:
        latitude = coordinate(query, "lat", -90, 90)
        longitude = coordinate(query, "lng", -180, 180)
    except ValueError as error:
        return 400, {"status": "error", "message": str(error)}
    try:
        radius_m = float(query.get("radius_m", ["100"])[0])
        pixel_size_m = float(query.get("pixel_size_m", ["0.25"])[0])
    except (TypeError, ValueError):
        return 400, {"status": "error", "message": "radius_m and pixel_size_m must be numbers."}
    radius_m = max(50.0, min(radius_m, 250.0))
    pixel_size_m = 0.25 if pixel_size_m not in {0.1, 0.25} else pixel_size_m
    quality = (query.get("quality", ["HIGH"])[0] or "HIGH").upper()
    if quality not in {"HIGH", "MEDIUM", "BASE"}:
        return 400, {"status": "error", "message": "quality must be HIGH, MEDIUM or BASE."}

    status, payload = google_request(
        GOOGLE_DATA_LAYERS_ENDPOINT,
        {
            "location.latitude": f"{latitude:.7f}",
            "location.longitude": f"{longitude:.7f}",
            "radiusMeters": f"{radius_m:.1f}",
            "view": "IMAGERY_LAYERS",
            "requiredQuality": quality,
            "pixelSizeMeters": f"{pixel_size_m:.2f}",
        },
    )
    if status == 503 and payload.get("status") == "not_configured":
        return status, payload
    if status != 200 or not payload.get("rgbUrl"):
        error = payload.get("error", {}) if isinstance(payload, dict) else {}
        return 502, {
            "status": "upstream_error",
            "provider": "Google Solar API",
            "message": "Google did not return live RGB imagery for this area.",
            "google_status_code": status,
            "google_error_message": error.get("message"),
            "hint": "Confirm Solar API is enabled, billing is active, and imagery coverage exists at this point.",
        }

    try:
        import numpy as np
        import rasterio
        from PIL import Image
    except ImportError as error:
        return 503, {
            "status": "not_ready",
            "message": "Live GeoTIFF overlay needs rasterio, numpy and pillow in the API environment.",
            "detail": str(error),
        }

    image_status, image_bytes, image_error = google_fetch_binary(payload["rgbUrl"])
    if image_status != 200:
        return 502, {
            "status": "upstream_error",
            "provider": "Google Solar API",
            "message": "Google returned the imagery URL but the RGB GeoTIFF could not be fetched.",
            "google_status_code": image_status,
            "google_error_message": image_error.get("error", {}).get("message"),
        }
    try:
        with rasterio.MemoryFile(image_bytes) as memory_file:
            with memory_file.open() as dataset:
                array = dataset.read()
                bounds = dataset.bounds
                if dataset.crs and str(dataset.crs).upper() not in {"EPSG:4326", "OGC:CRS84"}:
                    from rasterio.warp import transform_bounds
                    west, south, east, north = transform_bounds(dataset.crs, "EPSG:4326", *bounds)
                else:
                    west, south, east, north = bounds.left, bounds.bottom, bounds.right, bounds.top
        if array.shape[0] == 1:
            array = np.repeat(array, 3, axis=0)
        rgb = array[:3].astype("float32")
        output = np.zeros_like(rgb, dtype="uint8")
        for index, band in enumerate(rgb):
            low, high = np.percentile(band, [2, 98])
            if high <= low:
                low, high = float(band.min()), float(band.max())
            output[index] = np.clip((band - low) * 255 / max(high - low, 1), 0, 255).astype("uint8")
        image = Image.fromarray(np.transpose(output, (1, 2, 0)), mode="RGB")
        if max(image.size) > 1600:
            scale = 1600 / max(image.size)
            image = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.Resampling.LANCZOS)
        png = io.BytesIO()
        image.save(png, format="PNG", optimize=True)
    except Exception as error:
        return 502, {"status": "error", "message": "The returned GeoTIFF could not be converted to a map image.", "detail": str(error)}

    return 200, {
        "status": "ok",
        "provider": "Google Solar API",
        "live_only": True,
        "imagery": {
            "quality": quality,
            "capture_date": payload.get("imageryDate"),
            "processed_date": payload.get("imageryProcessedDate"),
            "pixel_size_m": pixel_size_m,
        },
        "bounds": [[south, west], [north, east]],
        "image_data_url": "data:image/png;base64," + base64.b64encode(png.getvalue()).decode("ascii"),
        "attribution": "Imagery provided live by Google Solar API; temporary in-memory rendering only.",
        "policy": "This live overlay is not stored as an open training dataset.",
    }


class SolarApiHandler(BaseHTTPRequestHandler):
    server_version = "SolarIntelligencePython/0.1"

    def _send(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):  # noqa: N802
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        if parsed.path == "/api/health":
            self._send(200, {"status": "ok", "service": "solar-intelligence-api", "runtime": "python"})
        elif parsed.path == "/api/solar/status":
            catalog = load_catalog()
            assets = load_assets()
            buildings = building_summary()
            self._send(200, {
                "status": "data_available" if assets else "pipeline_ready_no_validated_assets",
                "pilot": "Gauteng, South Africa",
                "validated_asset_count": len(assets),
                "building_candidate_count": buildings["feature_count"],
                "building_candidate_files": buildings["files"],
                "sources_registered": len(catalog.get("sources", [])),
                "source_catalog_generated_at": catalog.get("generated_at_utc"),
                "public_result_policy": "Do not publish fabricated property probabilities.",
                "next_step": "Ingest licensed imagery and reviewed labels.",
                "readiness": data_readiness(),
            })
        elif parsed.path == "/api/solar/readiness":
            self._send(200, data_readiness())
        elif parsed.path == "/api/solar/model/status":
            self._send(200, pv_model_status())
        elif parsed.path == "/api/solar/sources":
            self._send(200, {"status": "ok", "sources": load_catalog().get("sources", [])})
        elif parsed.path == "/api/solar/buildings/summary":
            summary = building_summary()
            self._send(200, {
                "status": "ok",
                "pilot": "Gauteng, South Africa",
                **summary,
                "solar_observations": len(load_assets()),
                "note": "Building candidates are real mapped features; they are not solar observations.",
            })
        elif parsed.path == "/api/solar/buildings/open":
            status, payload = open_buildings_nearby(query)
            self._send(status, payload)
        elif parsed.path == "/api/solar/demo":
            self._send(200, solar_demo(query.get("location", ["Gauteng"])[0], query.get("segment", ["residential"])[0]))
        elif parsed.path == "/api/solar/estimate":
            self._send(200, sizing_scenario(query))
        elif parsed.path == "/api/solar/google/status":
            self._send(200, google_status())
        elif parsed.path == "/api/solar/google/geocode":
            status, payload = google_geocode(query)
            self._send(status, payload)
        elif parsed.path == "/api/solar/google/building-insights":
            status, payload = google_building_insights(query)
            self._send(status, payload)
        elif parsed.path == "/api/solar/google/rgb-imagery":
            status, payload = google_rgb_imagery(query)
            self._send(status, payload)
        else:
            self._send(404, {"status": "error", "message": "Route not found."})

    def do_POST(self):  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path != "/api/solar/model/predict":
            self._send(404, {"status": "error", "message": "Route not found."})
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            if content_length <= 0 or content_length > 16 * 1024 * 1024:
                raise ValueError("Send a JSON image payload smaller than 16 MB.")
            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
            image = payload.get("image")
            threshold = payload.get("threshold", 0.5)
            result = predict_pv_image(image, threshold)
            self._send(200, result)
        except (ValueError, json.JSONDecodeError) as error:
            self._send(400, {"status": "error", "message": str(error)})
        except Exception as error:  # Keep model failures visible in the UI without crashing the API.
            self._send(503, {
                "status": "not_ready",
                "message": str(error),
                "model": pv_model_status(),
            })

    def log_message(self, format_string, *args):
        print("[solar-api] " + format_string % args)


def main():
    parser = argparse.ArgumentParser(description="Run the Solar Intelligence local API")
    parser.add_argument("--host", default=os.environ.get("SOLAR_API_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("SOLAR_API_PORT", "4100")))
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), SolarApiHandler)
    display_host = "127.0.0.1" if args.host in {"0.0.0.0", "::"} else args.host
    print(f"Solar Intelligence Python API running at http://{display_host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSolar Intelligence API stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
