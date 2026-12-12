"""Public agriculture image inference API.

This service contains only the reviewed baseline model artifact. Training data
and the research notebook remain private; the public endpoint accepts an image
and returns an exploratory crop-class prediction.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import joblib
import numpy as np
import pandas as pd
from PIL import Image
from sklearn.calibration import calibration_curve
from sklearn.metrics import accuracy_score, average_precision_score, brier_score_loss, f1_score, mean_absolute_error, mean_squared_error, r2_score, roc_auc_score


SERVICE_ROOT = Path(__file__).resolve().parent
MODEL_PATH = SERVICE_ROOT / "agriculture_crop_baseline.joblib"
MAX_IMAGE_BYTES = 12_000_000
LOADED_MODEL = joblib.load(MODEL_PATH) if MODEL_PATH.exists() else None
if isinstance(LOADED_MODEL, dict) and "model" in LOADED_MODEL:
    MODEL = LOADED_MODEL["model"]
    MODEL_METADATA = LOADED_MODEL
else:
    MODEL = LOADED_MODEL
    MODEL_METADATA = {}
MODEL_CLASSES = MODEL_METADATA.get("classes") or (MODEL.classes_.tolist() if MODEL is not None else [])
MODEL_METRICS = MODEL_METADATA.get("metrics") or {}
PUBLIC_MODELS_PATH = SERVICE_ROOT / "public_models.joblib"
PUBLIC_MODELS = joblib.load(PUBLIC_MODELS_PATH) if PUBLIC_MODELS_PATH.exists() else {}

PUBLIC_MODEL_CATALOG = [
    {"id": "credit-risk", "title": "Credit risk explorer", "description": "A calibrated default-risk research model for risk ranking, reason codes and population-fit exploration.", "kind": "classification", "status": "planned", "industry": "Financial services / lending", "data_source": "Archived loan-performance research data; no customer data is uploaded to this public preview.", "data_needed": "One row per application or account with financial and credit-behaviour fields. The default target is optional for prediction-only scoring and required for evaluation.", "limitations": "Research evidence only; not an affordability, approval or regulatory decision system."},
    {"id": "fraud-monitoring", "title": "Fraud monitoring explorer", "description": "An unsupervised transaction-screening model that prioritises unusual records for human review.", "kind": "anomaly", "status": "planned", "industry": "Banking / payments / AML", "data_source": "Archived transaction records without a verified fraud label.", "data_needed": "One row per transaction with amount, account context, channel and behaviour fields.", "limitations": "Flags unusual records for review; it does not prove fraud or replace investigation controls."},
    {"id": "automotive-value", "title": "Automotive value explorer", "description": "A tuned vehicle-price research model with prediction ranges, residual analysis and explainable drivers.", "kind": "regression", "status": "planned", "industry": "Automotive / mobility", "data_source": "Archived vehicle listings and specifications in the private automotive research archive.", "data_needed": "One row per vehicle with specification, condition, ownership and usage fields. Price is optional for prediction-only scoring.", "limitations": "Estimates depend on market, geography, date and data quality; intervals are not guaranteed sale prices."},
    {"id": "vehicle-carbon", "title": "Vehicle Specs & Carbon Footprint (2015-2026)", "description": "An ESG and mobility model for estimating vehicle tailpipe carbon emissions from modern EV and ICE specifications.", "kind": "regression", "status": "planned", "industry": "ESG / sustainability / mobility", "data_source": "U.S. Department of Energy vehicle specifications filtered to model years 2015-2026, including EV and ICE powertrain, efficiency and tailpipe CO2 fields.", "data_needed": "One row per vehicle with powertrain, efficiency, engine and vehicle-category fields. CO2 emissions are optional for prediction-only scoring.", "limitations": "Tailpipe-use proxy, not a full lifecycle footprint; manufacturing, electricity mix, route and maintenance are separate factors."},
    {"id": "insurance-risk", "title": "Health insurance lead explorer", "description": "A lead-response research model for exploring which health-insurance prospects are more likely to respond to an offer.", "kind": "classification", "status": "planned", "industry": "Insurance / customer analytics", "data_source": "Archived health-insurance lead data from the private insurance research archive.", "data_needed": "One row per prospect with demographic, region, accommodation, policy and premium fields. Response is optional for prediction-only scoring.", "limitations": "Lead-response research only; not underwriting, pricing, medical assessment or eligibility advice."},
    {"id": "investment-profile", "title": "Investment profile explorer", "description": "A small-sample profile model that explores which investment avenue best matches a stated investor profile.", "kind": "classification", "status": "planned", "industry": "Investments / wealth", "data_source": "A small investor-survey dataset in the private investments research archive.", "data_needed": "One row per investor profile with age, objectives, horizon, monitoring preference and survey responses.", "limitations": "Exploratory profiling, not financial advice or a recommendation to buy or sell."},
]

for catalog_entry in PUBLIC_MODEL_CATALOG:
    artifact = PUBLIC_MODELS.get(catalog_entry["id"])
    catalog_entry.update({
        "status": "ready" if artifact else "planned",
        "target_column": artifact.get("target_column") if artifact else None,
        "required_columns": artifact.get("required_columns", []) if artifact else [],
        "classes": artifact.get("classes", []) if artifact else [],
        "training_rows": artifact.get("training_rows") if artifact else None,
        "metrics": artifact.get("metrics", {}) if artifact else {},
        "tuning": {"method": "Public serving artifact; private training recipe withheld", "reference": "held-out testing split"},
    })


def json_default(value: Any) -> Any:
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value)
    if isinstance(value, np.ndarray):
        return value.tolist()
    return str(value)


def public_bins(values: Any, count: int = 10) -> list[dict[str, Any]]:
    values = np.asarray(values, dtype=float)
    if len(values) == 0:
        return []
    low, high = float(np.nanmin(values)), float(np.nanmax(values))
    if low == high:
        high = low + 1.0
    edges = np.linspace(low, high, count + 1)
    counts, _ = np.histogram(values, bins=edges)
    precision = 2 if low >= 0 and high <= 1 else 0
    return [{"label": (f"{edges[index]:.{precision}f}" if precision else f"{edges[index]:,.0f}"), "count": int(counts[index]), "share": float(counts[index] / len(values))} for index in range(len(counts))]


def public_calibration(y_true: np.ndarray, probability: np.ndarray) -> list[dict[str, float]]:
    try:
        observed, predicted = calibration_curve(y_true, probability, n_bins=8, strategy="quantile")
        return [{"predicted": float(x), "observed": float(y)} for x, y in zip(predicted, observed)]
    except Exception:
        return []


def public_explanations(artifact: dict[str, Any], transformed: Any) -> list[dict[str, Any]]:
    importances = np.asarray(getattr(artifact["model"], "feature_importances_", []), dtype=float)
    if not len(importances):
        return []
    matrix = np.asarray(transformed, dtype=float)
    scale = np.mean(np.abs(matrix), axis=0) if matrix.ndim == 2 else np.ones(len(importances))
    scores = importances * np.maximum(scale, 1e-9)
    names = artifact.get("feature_names", [])
    order = np.argsort(scores)[::-1][:10]
    return [{"feature": names[index] if index < len(names) else f"feature_{index + 1}", "importance": float(scores[index])} for index in order]


def score_public_model(model_id: str, rows: list[dict[str, Any]], target_column: str | None) -> dict[str, Any]:
    artifact = PUBLIC_MODELS.get(model_id)
    if not artifact:
        raise ValueError("This public model is not currently available.")
    if not rows:
        raise ValueError("No CSV rows were supplied.")
    frame = pd.DataFrame(rows[:5000]).replace({"": np.nan, "null": np.nan, "None": np.nan})
    required = artifact["required_columns"]
    missing = [column for column in required if column not in frame.columns]
    if missing:
        raise ValueError("Missing required columns: " + ", ".join(missing[:12]))
    for column in artifact.get("numeric_columns", []):
        if column in frame:
            frame[column] = pd.to_numeric(frame[column], errors="coerce")
    transformed = artifact["preprocessor"].transform(frame[required])
    model = artifact["model"]
    kind = artifact["kind"]
    explanations = public_explanations(artifact, transformed)
    metrics = None
    if kind == "anomaly":
        values = -model.score_samples(transformed)
        threshold = float(artifact["metrics"].get("anomaly_threshold", np.quantile(values, 0.97)))
        predictions = []
        for index, row in frame.iterrows():
            score = float(values[index])
            output = {key: json_default(value) for key, value in row.to_dict().items()}
            output.update({"row": index + 1, "prediction": "Review" if score >= threshold else "Typical", "anomaly_score": score, "review_priority": "High" if score >= threshold else "Routine"})
            predictions.append(output)
    elif kind == "classification":
        probabilities = model.predict_proba(transformed)
        classes = [str(value) for value in artifact.get("classes", model.classes_.tolist())]
        multiclass = len(classes) > 2
        if multiclass:
            indices = np.argmax(probabilities, axis=1)
            values = np.max(probabilities, axis=1)
        else:
            values = probabilities[:, 1]
            indices = (values >= 0.5).astype(int)
        predictions = []
        for index, row in frame.iterrows():
            output = {key: json_default(value) for key, value in row.to_dict().items()}
            if multiclass:
                output.update({"row": index + 1, "prediction": classes[int(indices[index])], "probability": float(values[index]), "class_probabilities": {classes[class_index]: float(probabilities[index, class_index]) for class_index in range(len(classes))}, "risk_band": "Higher confidence" if values[index] >= 0.6 else "Review"})
            else:
                output.update({"row": index + 1, "prediction": int(indices[index]), "probability": float(values[index]), "risk_band": "High" if values[index] >= 0.5 else "Lower"})
            predictions.append(output)
        if target_column and target_column in frame.columns:
            target_values = frame[target_column].astype(str).map({label: index for index, label in enumerate(classes)})
            valid = target_values.notna().to_numpy()
            if valid.any():
                y_true = target_values.to_numpy()[valid].astype(int)
                if multiclass:
                    scored = probabilities[valid]
                    scored_prediction = np.argmax(scored, axis=1)
                    metrics = {"multiclass": True, "class_count": len(classes), "accuracy": float(accuracy_score(y_true, scored_prediction)), "f1_weighted": float(f1_score(y_true, scored_prediction, average="weighted", zero_division=0)), "calibration": []}
                else:
                    probability = values[valid]
                    prediction = (probability >= 0.5).astype(int)
                    metrics = {"roc_auc": float(roc_auc_score(y_true, probability)) if len(np.unique(y_true)) > 1 else None, "average_precision": float(average_precision_score(y_true, probability)) if y_true.sum() else None, "f1_at_operating_threshold": float(f1_score(y_true, prediction, zero_division=0)), "operating_threshold": 0.5, "brier_score": float(brier_score_loss(y_true, probability)), "calibration": public_calibration(y_true, probability)}
    else:
        values = model.predict(transformed)
        interval = float(artifact["metrics"].get("prediction_interval_90", 0.0))
        predictions = []
        for index, row in frame.iterrows():
            output = {key: json_default(value) for key, value in row.to_dict().items()}
            output.update({"row": index + 1, "prediction": float(values[index]), "lower": float(values[index] - interval), "upper": float(values[index] + interval)})
            predictions.append(output)
        if target_column and target_column in frame.columns:
            y_true = pd.to_numeric(frame[target_column], errors="coerce").to_numpy()
            valid = np.isfinite(y_true)
            if valid.any():
                metrics = {"mae": float(mean_absolute_error(y_true[valid], values[valid])), "rmse": float(np.sqrt(mean_squared_error(y_true[valid], values[valid]))), "r2": float(r2_score(y_true[valid], values[valid]))}
    distribution = public_bins(values)
    return {"model": model_id, "predictions": predictions, "metrics": metrics, "explanations": explanations, "local_explanations": [], "distribution": distribution, "comparison": {"score_distribution": {"reference": artifact["metrics"].get("prediction_bins", []), "uploaded": distribution}, "feature_importance": {"reference": artifact.get("reference_explanations", []), "uploaded": explanations}}, "rows_scored": len(frame), "truncated": len(rows) > 5000, "limitations": "Public serving artifact only. Reference curves and importance are from the private model evaluation split; uploaded explanations are exploratory proxies, not causal evidence."}


def features(image_bytes: bytes) -> np.ndarray:
    with Image.open(io.BytesIO(image_bytes)) as image:
        rgb = np.asarray(image.convert("RGB").resize((64, 64)), dtype=np.float32) / 255.0
    gray = np.dot(rgb[..., :3], np.asarray([0.299, 0.587, 0.114], dtype=np.float32))
    gx = np.zeros_like(gray)
    gy = np.zeros_like(gray)
    gx[:, 1:-1] = (gray[:, 2:] - gray[:, :-2]) * 0.5
    gy[1:-1, :] = (gray[2:, :] - gray[:-2, :]) * 0.5
    magnitude = np.sqrt(gx * gx + gy * gy)
    orientation = np.mod(np.arctan2(gy, gx), np.pi)
    bins = 9
    cell = 8
    cells = np.zeros((8, 8, bins), dtype=np.float32)
    for row in range(8):
        for column in range(8):
            cell_angles = orientation[row * cell:(row + 1) * cell, column * cell:(column + 1) * cell]
            cell_magnitudes = magnitude[row * cell:(row + 1) * cell, column * cell:(column + 1) * cell]
            indices = np.minimum((cell_angles / np.pi * bins).astype(int), bins - 1)
            for bucket in range(bins):
                cells[row, column, bucket] = float(cell_magnitudes[indices == bucket].sum())
    hog_blocks = []
    for row in range(7):
        for column in range(7):
            block = cells[row:row + 2, column:column + 2].reshape(-1)
            hog_blocks.append(block / np.sqrt(float(np.dot(block, block)) + 1e-6))
    hog = np.concatenate(hog_blocks).astype(np.float32)
    histograms = np.concatenate([
        np.histogram(rgb[:, :, channel], bins=16, range=(0.0, 1.0), density=True)[0]
        for channel in range(3)
    ]).astype(np.float32)
    spatial = rgb.reshape(8, 8, 8, 8, 3).mean(axis=(1, 3)).reshape(-1).astype(np.float32)
    summary = np.concatenate([rgb.mean(axis=(0, 1)), rgb.std(axis=(0, 1))]).astype(np.float32)
    return np.concatenate([hog, histograms, spatial, summary]).reshape(1, -1)


def predict(image_bytes: bytes, filename: str) -> dict[str, Any]:
    if MODEL is None:
        raise RuntimeError("Agriculture model artifact is unavailable")
    image_features = features(image_bytes)
    probabilities = MODEL.predict_proba(image_features)[0]
    prediction = str(MODEL.predict(image_features)[0])
    class_probabilities = {str(label): float(probabilities[index]) for index, label in enumerate(MODEL.classes_)}
    return {
        "model": "agriculture-crop-image",
        "predictions": [{
            "row": 1,
            "filename": filename,
            "prediction": prediction,
            "probability": float(max(probabilities)),
            "class_probabilities": class_probabilities,
        }],
        "metrics": {
            **MODEL_METRICS,
            "class_count": len(MODEL_CLASSES),
            "multiclass": True,
            "explanation_method": "Colour/texture representation; image saliency is not included in this lightweight public model.",
        },
        "distribution": [
            {"label": label, "count": round(probability * 100)}
            for label, probability in class_probabilities.items()
        ],
        "explanations": [],
        "local_explanations": [],
        "limitations": "Exploratory research model trained on an audited open-image collection; not a disease, yield or agronomy diagnostic. Low-confidence results require review.",
        "rows_scored": 1,
    }


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, default=json_default, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_json(204, {})

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
        if path == "/api/health":
            self.send_json(200, {"status": "ok", "service": "agriculture-image-api", "model_status": "ready" if MODEL is not None else "error", "classes": MODEL_CLASSES})
            return
        if path == "/api/models":
            agriculture = {"id": "agriculture-crop-image", "title": "Agriculture Crop Image Explorer", "description": "Classifies a crop or fruit image into a focused research catalogue using a HOG and balanced ExtraTrees ensemble.", "kind": "image-classification", "status": "ready" if MODEL is not None else "error", "industry": "Agriculture / crop intelligence", "classes": MODEL_CLASSES, "training_rows": MODEL_METADATA.get("training_rows"), "metrics": {**MODEL_METRICS, "class_count": len(MODEL_CLASSES), "multiclass": True}, "data_source": "Audited open-image collection with source and licence metadata; a focused nine-class catalogue was selected after validation review.", "data_needed": "One clear JPEG, JPG, PNG or WEBP crop/fruit image. Field and harvested examples are supported, but the current model is exploratory.", "limitations": "Exploratory image classification; not a disease, yield, species-certification or agronomy diagnostic. Review low-confidence results."}
            self.send_json(200, {"models": [agriculture, *PUBLIC_MODEL_CATALOG]})
            return
        self.send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
        parts = path.split("/")
        if len(parts) == 5 and parts[1:3] == ["api", "models"] and parts[4] == "score":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 8_000_000:
                    raise ValueError("CSV payload is missing or too large")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                self.send_json(200, score_public_model(parts[3], payload.get("rows", []), payload.get("target_column")))
            except Exception as error:
                self.send_json(400, {"error": str(error)})
            return
        if path != "/api/models/agriculture-crop-image/image-score":
            self.send_json(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_IMAGE_BYTES * 2:
                raise ValueError("Image upload is missing or too large")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            encoded = str(payload.get("image_base64", ""))
            if "," in encoded:
                encoded = encoded.split(",", 1)[1]
            image_bytes = base64.b64decode(encoded, validate=True)
            if len(image_bytes) > MAX_IMAGE_BYTES:
                raise ValueError("Image must be under 12 MB")
            self.send_json(200, predict(image_bytes, str(payload.get("filename", "uploaded-image"))))
        except Exception as error:
            self.send_json(400, {"error": str(error)})

    def log_message(self, format: str, *args: Any) -> None:
        print(f"[agriculture-api] {format % args}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4201)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"Agriculture image API listening at http://{args.host}:{args.port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
