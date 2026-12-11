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
from PIL import Image


SERVICE_ROOT = Path(__file__).resolve().parent
MODEL_PATH = SERVICE_ROOT / "agriculture_crop_baseline.joblib"
MAX_IMAGE_BYTES = 12_000_000
MODEL = joblib.load(MODEL_PATH) if MODEL_PATH.exists() else None
MODEL_CLASSES = MODEL.classes_.tolist() if MODEL is not None else []

PUBLIC_MODEL_CATALOG = [
    {"id": "credit-risk", "title": "Credit risk explorer", "description": "A calibrated default-risk research model for risk ranking, reason codes and population-fit exploration.", "kind": "classification", "status": "planned", "industry": "Financial services / lending", "data_source": "Archived loan-performance research data; no customer data is uploaded to this public preview.", "data_needed": "One row per application or account with financial and credit-behaviour fields. The default target is optional for prediction-only scoring and required for evaluation.", "limitations": "Research evidence only; not an affordability, approval or regulatory decision system."},
    {"id": "fraud-monitoring", "title": "Fraud monitoring explorer", "description": "An unsupervised transaction-screening model that prioritises unusual records for human review.", "kind": "anomaly", "status": "planned", "industry": "Banking / payments / AML", "data_source": "Archived transaction records without a verified fraud label.", "data_needed": "One row per transaction with amount, account context, channel and behaviour fields.", "limitations": "Flags unusual records for review; it does not prove fraud or replace investigation controls."},
    {"id": "automotive-value", "title": "Automotive value explorer", "description": "A tuned vehicle-price research model with prediction ranges, residual analysis and explainable drivers.", "kind": "regression", "status": "planned", "industry": "Automotive / mobility", "data_source": "Archived vehicle listings and specifications in the private automotive research archive.", "data_needed": "One row per vehicle with specification, condition, ownership and usage fields. Price is optional for prediction-only scoring.", "limitations": "Estimates depend on market, geography, date and data quality; intervals are not guaranteed sale prices."},
    {"id": "vehicle-carbon", "title": "Vehicle Specs & Carbon Footprint (2015-2026)", "description": "An ESG and mobility model for estimating vehicle tailpipe carbon emissions from modern EV and ICE specifications.", "kind": "regression", "status": "planned", "industry": "ESG / sustainability / mobility", "data_source": "U.S. Department of Energy vehicle specifications filtered to model years 2015-2026, including EV and ICE powertrain, efficiency and tailpipe CO2 fields.", "data_needed": "One row per vehicle with powertrain, efficiency, engine and vehicle-category fields. CO2 emissions are optional for prediction-only scoring.", "limitations": "Tailpipe-use proxy, not a full lifecycle footprint; manufacturing, electricity mix, route and maintenance are separate factors."},
    {"id": "insurance-risk", "title": "Health insurance lead explorer", "description": "A lead-response research model for exploring which health-insurance prospects are more likely to respond to an offer.", "kind": "classification", "status": "planned", "industry": "Insurance / customer analytics", "data_source": "Archived health-insurance lead data from the private insurance research archive.", "data_needed": "One row per prospect with demographic, region, accommodation, policy and premium fields. Response is optional for prediction-only scoring.", "limitations": "Lead-response research only; not underwriting, pricing, medical assessment or eligibility advice."},
    {"id": "investment-profile", "title": "Investment profile explorer", "description": "A small-sample profile model that explores which investment avenue best matches a stated investor profile.", "kind": "classification", "status": "planned", "industry": "Investments / wealth", "data_source": "A small investor-survey dataset in the private investments research archive.", "data_needed": "One row per investor profile with age, objectives, horizon, monitoring preference and survey responses.", "limitations": "Exploratory profiling, not financial advice or a recommendation to buy or sell."},
]


def json_default(value: Any) -> Any:
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value)
    if isinstance(value, np.ndarray):
        return value.tolist()
    return str(value)


def features(image_bytes: bytes) -> np.ndarray:
    with Image.open(io.BytesIO(image_bytes)) as image:
        pixels = np.asarray(image.convert("RGB").resize((24, 24)), dtype=np.float32) / 255.0
    resized = pixels.reshape(-1)
    histograms = np.concatenate([
        np.histogram(pixels[:, :, channel], bins=16, range=(0.0, 1.0), density=True)[0]
        for channel in range(3)
    ]).astype(np.float32)
    summary = np.concatenate([pixels.mean(axis=(0, 1)), pixels.std(axis=(0, 1))]).astype(np.float32)
    return np.concatenate([resized, histograms, summary]).reshape(1, -1)


def predict(image_bytes: bytes, filename: str) -> dict[str, Any]:
    if MODEL is None:
        raise RuntimeError("Agriculture model artifact is unavailable")
    probabilities = MODEL.predict_proba(features(image_bytes))[0]
    prediction = str(MODEL.predict(features(image_bytes))[0])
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
            "accuracy": 0.925,
            "f1_macro": 0.9244136704052315,
            "f1_weighted": 0.9244136704052315,
            "class_count": len(MODEL_CLASSES),
            "multiclass": True,
            "explanation_method": "Colour/texture representation; pixel-level saliency is not included in the public baseline.",
        },
        "distribution": [
            {"label": label, "count": round(probability * 100)}
            for label, probability in class_probabilities.items()
        ],
        "explanations": [],
        "local_explanations": [],
        "limitations": "Exploratory research baseline trained on 999 labelled images; not a disease, yield or agronomy diagnostic.",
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
            agriculture = {"id": "agriculture-crop-image", "title": "Agriculture Crop Image Explorer", "description": "Classifies a crop image into one of five research classes using a lightweight colour and texture baseline.", "kind": "image-classification", "status": "ready" if MODEL is not None else "error", "industry": "Agriculture / crop intelligence", "classes": MODEL_CLASSES, "data_source": "999 labelled crop images across jute, maize, rice, sugarcane and wheat.", "data_needed": "One JPEG, JPG or PNG crop image.", "limitations": "Exploratory baseline; not a disease, yield or agronomy diagnostic."}
            self.send_json(200, {"models": [agriculture, *PUBLIC_MODEL_CATALOG]})
            return
        self.send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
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
