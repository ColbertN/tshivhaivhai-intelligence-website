"""Local-only modelling lab API.

This service deliberately stays separate from the public Solar Intelligence API.
It trains small, reproducible demonstration models from the local modelling
archive and exposes only scoring/reporting endpoints to the browser.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import math
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import numpy as np
import optuna
import pandas as pd
import shap
from PIL import Image
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    log_loss,
    mean_absolute_error,
    mean_squared_error,
    precision_recall_curve,
    r2_score,
    roc_auc_score,
)
from sklearn.model_selection import KFold, StratifiedKFold, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
from xgboost import XGBClassifier, XGBRegressor
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.ensemble import ExtraTreesClassifier, IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline as SklearnPipeline
from sklearn.preprocessing import StandardScaler


optuna.logging.set_verbosity(optuna.logging.WARNING)

WEBSITE_ROOT = Path(__file__).resolve().parents[2]
WORKSPACE_ROOT = WEBSITE_ROOT.parent
MODELLING_ROOT = WORKSPACE_ROOT / "projects" / "03_modelling"
MAX_TRAIN_ROWS = 12000
MAX_SCORE_ROWS = 5000


def _json_default(value: Any) -> Any:
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value)
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, pd.Timestamp):
        return value.isoformat()
    if pd.isna(value):
        return None
    return str(value)


def _json_bytes(payload: Any) -> bytes:
    return json.dumps(payload, default=_json_default, allow_nan=False).encode("utf-8")


def _clean_frame(frame: pd.DataFrame) -> pd.DataFrame:
    frame = frame.copy()
    for column in frame.columns:
        if frame[column].dtype == "object":
            frame[column] = frame[column].replace({"": np.nan, "null": np.nan, "None": np.nan})
    return frame


def _make_preprocessor(frame: pd.DataFrame) -> tuple[ColumnTransformer, list[str], list[str]]:
    numeric = frame.select_dtypes(include=[np.number]).columns.tolist()
    categorical = [column for column in frame.columns if column not in numeric]
    numeric_pipeline = Pipeline([("imputer", SimpleImputer(strategy="median"))])
    categorical_pipeline = Pipeline(
        [
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ]
    )
    transformers = []
    if numeric:
        transformers.append(("numeric", numeric_pipeline, numeric))
    if categorical:
        transformers.append(("categorical", categorical_pipeline, categorical))
    return ColumnTransformer(transformers, remainder="drop", verbose_feature_names_out=False), numeric, categorical


def _sample_frame(frame: pd.DataFrame, target: str, limit: int = MAX_TRAIN_ROWS) -> pd.DataFrame:
    frame = frame.dropna(subset=[target]).copy()
    if len(frame) > limit:
        return frame.sample(limit, random_state=42)
    return frame


def _read_source(path: Path, member: str | None = None) -> pd.DataFrame:
    if path.suffix.lower() != ".zip":
        return pd.read_csv(path)
    with zipfile.ZipFile(path) as archive:
        csv_members = [name for name in archive.namelist() if name.lower().endswith(".csv")]
        selected = member or (csv_members[0] if csv_members else None)
        if not selected:
            raise FileNotFoundError(f"No CSV member found in {path}")
        return pd.read_csv(archive.open(selected))


def _safe_feature_names(preprocessor: ColumnTransformer, fallback: list[str]) -> list[str]:
    try:
        return list(preprocessor.get_feature_names_out())
    except Exception:
        return fallback


def _calibration_points(y_true: np.ndarray, probability: np.ndarray) -> list[dict[str, float]]:
    try:
        observed, predicted = calibration_curve(y_true, probability, n_bins=8, strategy="quantile")
        return [{"predicted": float(x), "observed": float(y)} for x, y in zip(predicted, observed)]
    except Exception:
        return []


def _multiclass_auc(y_true: np.ndarray, probabilities: np.ndarray) -> float | None:
    """Return weighted OVR AUC only when the validation slice contains every class."""
    if len(np.unique(y_true)) != probabilities.shape[1]:
        return None
    try:
        return float(roc_auc_score(y_true, probabilities, multi_class="ovr", average="weighted"))
    except ValueError:
        return None


def _bin_values(values: np.ndarray, bins: int = 10) -> list[dict[str, Any]]:
    values = np.asarray(values, dtype=float)
    if len(values) == 0:
        return []
    edges = np.linspace(float(np.nanmin(values)), float(np.nanmax(values)) or 1.0, bins + 1)
    counts, _ = np.histogram(values, bins=edges)
    precision = 2 if float(np.nanmax(values)) <= 1.0 and float(np.nanmin(values)) >= 0.0 else 0
    return [
        {"label": (f"{edges[i]:.{precision}f}" if precision else f"{edges[i]:,.0f}"), "count": int(counts[i]), "share": float(counts[i] / len(values))}
        for i in range(len(counts))
    ]


def _shap_summary(model: Any, matrix: np.ndarray, feature_names: list[str], row_index: int = 0) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    try:
        explainer = shap.TreeExplainer(model)
        values = explainer.shap_values(matrix[: min(len(matrix), 300)])
        if isinstance(values, list):
            values = values[-1]
        values = np.asarray(values)
        if values.ndim == 3:
            values = values[:, :, -1]
        mean_abs = np.mean(np.abs(values), axis=0)
        order = np.argsort(mean_abs)[::-1][:10]
        global_rows = [{"feature": feature_names[i], "importance": float(mean_abs[i])} for i in order]
        local_values = values[min(row_index, len(values) - 1)]
        local_order = np.argsort(np.abs(local_values))[::-1][:8]
        local_rows = [
            {"feature": feature_names[i], "contribution": float(local_values[i])}
            for i in local_order
        ]
        return global_rows, local_rows
    except Exception:
        return [], []


class ModelState:
    def __init__(self, model_id: str, title: str, kind: str, target: str, data_path: Path, description: str, industry: str, feature_columns: list[str] | None = None, data_source: str = "", data_needed: str = "", limitations: str = "", data_member: str | None = None, target_mode: str = "numeric"):
        self.model_id = model_id
        self.title = title
        self.kind = kind
        self.target = target
        self.data_path = data_path
        self.description = description
        self.industry = industry
        self.feature_columns = feature_columns
        self.data_source = data_source
        self.data_needed = data_needed
        self.limitations = limitations
        self.data_member = data_member
        self.target_mode = target_mode
        self.status = "queued"
        self.error: str | None = None
        self.model: Any = None
        self.base_model: Any = None
        self.preprocessor: ColumnTransformer | None = None
        self.feature_names: list[str] = []
        self.required_columns: list[str] = []
        self.metrics: dict[str, Any] = {}
        self.tuning: dict[str, Any] = {}
        self.training_rows = 0
        self.reference_rows: list[dict[str, Any]] = []
        self.reference_explanations: list[dict[str, Any]] = []
        self.classes: list[str] = []
        self.n_classes = 2

    def summary(self) -> dict[str, Any]:
        return {
            "id": self.model_id,
            "title": self.title,
            "kind": self.kind,
            "target_column": self.target,
            "description": self.description,
            "industry": self.industry,
            "stage": "local demonstration",
            "data_source": self.data_source,
            "data_needed": self.data_needed,
            "limitations": self.limitations,
            "classes": self.classes,
            "status": self.status,
            "error": self.error,
            "required_columns": self.required_columns,
            "training_rows": self.training_rows,
            "metrics": self.metrics,
            "tuning": self.tuning,
            "reference_explanations": self.reference_explanations,
        }


class ImageModelState:
    """Small, local image baseline for the agriculture upload lane."""

    def __init__(self) -> None:
        self.model_id = "agriculture-crop-image"
        self.title = "Agriculture Crop Image Explorer"
        self.kind = "image-classification"
        self.status = "queued"
        self.error: str | None = None
        self.model: Any = None
        self.classes: list[str] = []
        self.metrics: dict[str, Any] = {}
        self.training_rows = 0
        self.data_root = MODELLING_ROOT / "models" / "agriculture-crop-image" / "data" / "external" / "wikimedia_crops"
        self.manifest_path = MODELLING_ROOT / "models" / "agriculture-crop-image" / "data" / "processed" / "manifest.csv"

    @staticmethod
    def _features(image_bytes: bytes) -> np.ndarray:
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

    def summary(self) -> dict[str, Any]:
        return {
            "id": self.model_id,
            "title": self.title,
            "kind": self.kind,
            "target_column": "crop",
            "description": "Upload a crop or fruit image and receive an exploratory class prediction from the reviewed local image model.",
            "industry": "Agriculture / climate resilience",
            "stage": "local demonstration",
            "data_source": "Audited open-image collection with source and licence metadata; the active local model uses a focused nine-class catalogue after validation review.",
            "data_needed": "One JPEG, JPG or PNG crop/fruit image. Clear field or harvested images are recommended; this is not a disease or yield diagnostic.",
            "limitations": "Research image classification only; validate locally before any farm, agronomy or operational decision.",
            "classes": self.classes,
            "status": self.status,
            "error": self.error,
            "required_columns": [],
            "training_rows": self.training_rows,
            "metrics": self.metrics,
            "tuning": {"method": "Balanced ExtraTrees ensemble on HOG and colour features", "trials": 1},
        }

    def train(self) -> None:
        self.status = "training"
        try:
            if not self.manifest_path.exists():
                raise FileNotFoundError(f"Processed agriculture manifest not found: {self.manifest_path}")
            labels = pd.read_csv(self.manifest_path)
            labels = labels[labels["eligible_for_training"].astype(bool) & labels["split"].isin(["train", "test"])].copy()
            features: list[np.ndarray] = []
            targets: list[str] = []
            splits: list[str] = []
            for row in labels.itertuples(index=False):
                image_path = MODELLING_ROOT / "models" / "agriculture-crop-image" / str(row.image_path)
                if not image_path.exists():
                    continue
                try:
                    features.append(self._features(image_path.read_bytes())[0])
                    targets.append(str(row.label))
                    splits.append(str(row.split))
                except Exception:
                    continue
            if len(set(targets)) < 2:
                raise ValueError("Agriculture image labels contain fewer than two usable classes")
            X = np.asarray(features, dtype=np.float32)
            y = np.asarray(targets)
            self.classes = sorted(np.unique(y).tolist())
            self.training_rows = len(y)
            split_array = np.asarray(splits)
            train_mask = split_array == "train"
            test_mask = split_array == "test"
            X_train, X_test = X[train_mask], X[test_mask]
            y_train, y_test = y[train_mask], y[test_mask]
            self.model = SklearnPipeline([
                ("scale", StandardScaler()),
                ("classifier", ExtraTreesClassifier(n_estimators=350, class_weight="balanced", n_jobs=-1, random_state=42)),
            ])
            self.model.fit(X_train, y_train)
            predictions = self.model.predict(X_test)
            probabilities = self.model.predict_proba(X_test)
            self.metrics = {
                "accuracy": float(accuracy_score(y_test, predictions)),
                "f1_macro": float(f1_score(y_test, predictions, average="macro", zero_division=0)),
                "f1_weighted": float(f1_score(y_test, predictions, average="weighted", zero_division=0)),
                "log_loss": float(log_loss(y_test, probabilities, labels=self.model.classes_)),
                "class_count": len(self.classes),
                "train_rows": int(len(y_train)),
                "test_rows": int(len(y_test)),
                "multiclass": True,
                "calibration": [],
                "explanation_method": "HOG and colour representation; pixel-level saliency is not yet available.",
            }
            self.status = "ready"
        except Exception as error:
            self.status = "error"
            self.error = f"{type(error).__name__}: {error}"

    def score(self, image_bytes: bytes, filename: str) -> dict[str, Any]:
        if self.status != "ready" or self.model is None:
            raise RuntimeError(f"Model is {self.status}. Please wait for the local model lab to finish preparing it.")
        features = self._features(image_bytes)
        probabilities = self.model.predict_proba(features)[0]
        prediction = str(self.model.predict(features)[0])
        class_probabilities = {str(label): float(probabilities[index]) for index, label in enumerate(self.model.classes_)}
        return {
            "predictions": [{
                "row": 1,
                "filename": filename,
                "prediction": prediction,
                "probability": float(max(probabilities)),
                "class_probabilities": class_probabilities,
            }],
            "metrics": self.metrics,
            "explanations": [{"feature": "Image colour and texture representation", "importance": 1.0}],
            "local_explanations": [],
            "distribution": [{"label": label, "count": int(round(class_probabilities.get(label, 0.0) * 100)), "share": class_probabilities.get(label, 0.0)} for label in self.model.classes_],
            "rows_scored": 1,
            "truncated": False,
        }


class ModelRegistry:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.image_model = ImageModelState()
        self.models = {
            "credit-risk": ModelState(
                "credit-risk",
                "Credit risk explorer",
                "classification",
                "not.fully.paid",
                MODELLING_ROOT / "models" / "credit-risk" / "data" / "raw" / "loan_data.csv",
                "A calibrated default-risk model for exploring risk ranking, reason codes and population fit.",
                "Financial services / lending",
                data_source="Archived loan-performance research data in the local modelling archive; no customer data is uploaded to this demo.",
                data_needed="One row per application or account with the 13 required financial and credit-behaviour columns. The target not.fully.paid is optional for scoring and required for evaluation.",
                limitations="Research evidence only. It is not an affordability, approval or regulatory decision system.",
            ),
            "automotive-value": ModelState(
                "automotive-value",
                "Automotive value explorer",
                "regression",
                "price",
                MODELLING_ROOT / "models" / "automotive-value" / "data" / "raw" / "vehicle_price_prediction.csv",
                "A tuned vehicle-price model with prediction ranges, residual analysis and explainable drivers.",
                "Automotive / mobility",
                data_source="Archived vehicle listings and specifications in the local automotive research archive.",
                data_needed="One row per vehicle with specification, condition, ownership and usage fields. price is optional for prediction-only scoring.",
                limitations="Estimates depend on market, geography, date and data quality; the interval is not a guaranteed sale price.",
            ),
            "fraud-monitoring": ModelState(
                "fraud-monitoring",
                "Fraud monitoring explorer",
                "anomaly",
                "",
                MODELLING_ROOT / "models" / "fraud-monitoring" / "data" / "raw" / "bank_transactions_data_2.csv",
                "An unsupervised transaction-screening model that prioritises unusual records for human review.",
                "Banking / payments / AML",
                ["TransactionAmount", "TransactionType", "CustomerAge", "CustomerOccupation", "TransactionDuration", "LoginAttempts", "AccountBalance", "Channel"],
                data_source="Archived transaction records without a verified fraud label.",
                data_needed="One row per transaction with amount, account context, channel and behaviour fields.",
                limitations="This flags unusual records for review; it does not prove fraud and should not replace investigation controls.",
            ),
            "vehicle-carbon": ModelState(
                "vehicle-carbon",
                "Vehicle Specs & Carbon Footprint (2015–2026)",
                "regression",
                "CO2_Emissions_g_per_mile",
                MODELLING_ROOT / "models" / "vehicle-carbon" / "data" / "raw" / "EV_vs_ICE_Vehicle_Specs_2015_2026.csv",
                "An ESG and mobility model for estimating vehicle tailpipe carbon emissions from modern EV and ICE specifications.",
                "ESG / sustainability / mobility",
                data_source="U.S. Department of Energy vehicle specifications filtered to model years 2015–2026, including EV and ICE powertrain, efficiency and tailpipe CO2 fields.",
                data_needed="One row per vehicle with powertrain, efficiency, engine and vehicle-category fields. CO2_Emissions_g_per_mile is optional for prediction-only scoring.",
                limitations="This is a tailpipe-use proxy, not a full lifecycle footprint; manufacturing, electricity mix, route and maintenance are separate factors.",
            ),
            "insurance-risk": ModelState(
                "insurance-risk",
                "Health insurance lead explorer",
                "classification",
                "Response",
                MODELLING_ROOT / "models" / "insurance-risk" / "data" / "raw" / "train.csv",
                "A lead-response model for exploring which health-insurance prospects are more likely to respond to an offer.",
                "Insurance / customer analytics",
                feature_columns=["City_Code", "Region_Code", "Accomodation_Type", "Reco_Insurance_Type", "Upper_Age", "Lower_Age", "Is_Spouse", "Health Indicator", "Holding_Policy_Duration", "Holding_Policy_Type", "Reco_Policy_Cat", "Reco_Policy_Premium"],
                data_source="Archived health-insurance lead data from the local insurance research archive; the source is a historical competition dataset.",
                data_needed="One row per prospect with demographic, region, accommodation, policy and premium fields. Response is optional for prediction-only scoring and required for evaluation.",
                limitations="This is lead-response research, not underwriting, pricing, medical assessment or eligibility advice.",
            ),
            "investment-profile": ModelState(
                "investment-profile",
                "Investment profile explorer",
                "classification",
                "Avenue",
                MODELLING_ROOT / "models" / "investment-profile" / "data" / "raw" / "Finance_data.csv",
                "A small-sample profile model that explores which investment avenue best matches a stated investor profile.",
                "Investments / wealth",
                data_source="A 40-row investor survey dataset in the local investments research archive.",
                data_needed="One row per investor profile with age, objectives, horizon, monitoring preference, expectations and survey responses. Avenue is optional for prediction-only scoring.",
                limitations="The dataset is very small and the output is an exploratory profile, not financial advice or a recommendation to buy or sell.",
                target_mode="categorical",
            ),
        }
        self.planned_models = [
        ]

    def start(self) -> None:
        for state in self.models.values():
            thread = threading.Thread(target=self._train, args=(state,), daemon=True)
            thread.start()
        threading.Thread(target=self.image_model.train, daemon=True).start()

    def _train(self, state: ModelState) -> None:
        with self.lock:
            state.status = "training"
        try:
            if not state.data_path.exists():
                raise FileNotFoundError(f"Training data not found: {state.data_path}")
            frame = _clean_frame(_read_source(state.data_path, state.data_member))
            if state.kind == "anomaly":
                if len(frame) > MAX_TRAIN_ROWS:
                    frame = frame.sample(MAX_TRAIN_ROWS, random_state=42)
            else:
                frame = _sample_frame(frame, state.target)
            if state.kind == "anomaly":
                X = frame[state.feature_columns].copy()
                y = None
            else:
                X = frame.drop(columns=[state.target])
                if state.feature_columns:
                    X = frame[state.feature_columns].copy()
                if state.target_mode == "categorical":
                    target_values = frame[state.target].astype("string")
                    valid = target_values.notna()
                    classes = sorted(target_values.loc[valid].unique().tolist())
                    mapping = {value: index for index, value in enumerate(classes)}
                    y = target_values.loc[valid].map(mapping).astype(int)
                    state.classes = classes
                    state.n_classes = len(classes)
                else:
                    y = pd.to_numeric(frame[state.target], errors="coerce")
                    valid = y.notna()
                X, y = X.loc[valid], y.loc[valid]
            state.training_rows = len(X)
            state.required_columns = X.columns.tolist()
            preprocessor, _, _ = _make_preprocessor(X)
            if state.kind == "anomaly":
                X_train, X_test = train_test_split(X, test_size=0.2, random_state=42)
                y_train = y_test = None
            else:
                X_train, X_test, y_train, y_test = train_test_split(
                    X, y, test_size=0.2, random_state=42, stratify=y if state.kind == "classification" else None
                )
            preprocessor.fit(X_train)
            X_train_t = preprocessor.transform(X_train)
            X_test_t = preprocessor.transform(X_test)
            feature_names = _safe_feature_names(preprocessor, X.columns.tolist())

            if state.kind == "anomaly":
                model = IsolationForest(n_estimators=220, max_samples="auto", contamination=0.03, random_state=42, n_jobs=2)
                model.fit(X_train_t)
                reference_scores = -model.score_samples(X_train_t)
                state.base_model = model
                state.model = model
                state.metrics = {
                    "anomaly_rate_reference": 0.03,
                    "anomaly_threshold": float(np.quantile(reference_scores, 0.97)),
                    "prediction_bins": _bin_values(reference_scores),
                }
                state.tuning = {"method": "IsolationForest research baseline", "contamination": 0.03, "objective": "unsupervised review prioritisation"}
                state.reference_rows = X_test.head(3).to_dict(orient="records")
            elif state.kind == "classification":
                y_train_arr = y_train.astype(int).to_numpy()
                y_test_arr = y_test.astype(int).to_numpy()
                multiclass = state.n_classes > 2
                if not multiclass:
                    positives = max(int(y_train_arr.sum()), 1)
                    negatives = max(len(y_train_arr) - positives, 1)
                    scale = negatives / positives

                def objective(trial: optuna.Trial) -> float:
                    model_kwargs = dict(
                        n_estimators=trial.suggest_int("n_estimators", 80, 220),
                        max_depth=trial.suggest_int("max_depth", 2, 6),
                        learning_rate=trial.suggest_float("learning_rate", 0.02, 0.2, log=True),
                        subsample=trial.suggest_float("subsample", 0.7, 1.0),
                        colsample_bytree=trial.suggest_float("colsample_bytree", 0.7, 1.0),
                        min_child_weight=trial.suggest_int("min_child_weight", 1, 8),
                        reg_lambda=trial.suggest_float("reg_lambda", 0.5, 8.0, log=True),
                        tree_method="hist",
                        n_jobs=2,
                        random_state=42,
                    )
                    if multiclass:
                        model_kwargs.update(objective="multi:softprob", num_class=state.n_classes, eval_metric="mlogloss")
                    else:
                        model_kwargs.update(scale_pos_weight=scale, eval_metric="logloss")
                    model = XGBClassifier(**model_kwargs)
                    folds = StratifiedKFold(n_splits=3, shuffle=True, random_state=42)
                    scores = []
                    for train_idx, valid_idx in folds.split(X_train_t, y_train_arr):
                        model.fit(X_train_t[train_idx], y_train_arr[train_idx])
                        probabilities = model.predict_proba(X_train_t[valid_idx])
                        if multiclass:
                            fold_auc = _multiclass_auc(y_train_arr[valid_idx], probabilities)
                            scores.append(fold_auc if fold_auc is not None else accuracy_score(y_train_arr[valid_idx], np.argmax(probabilities, axis=1)))
                        else:
                            scores.append(roc_auc_score(y_train_arr[valid_idx], probabilities[:, 1]))
                    return float(np.mean(scores))

                study = optuna.create_study(direction="maximize", sampler=optuna.samplers.TPESampler(seed=42))
                study.optimize(objective, n_trials=6, show_progress_bar=False)
                params = study.best_params
                final_kwargs = dict(**params, tree_method="hist", n_jobs=2, random_state=42)
                if multiclass:
                    final_kwargs.update(objective="multi:softprob", num_class=state.n_classes, eval_metric="mlogloss")
                else:
                    final_kwargs.update(scale_pos_weight=scale, eval_metric="logloss")
                base_model = XGBClassifier(**final_kwargs)
                base_model.fit(X_train_t, y_train_arr)
                if multiclass and int(np.min(np.bincount(y_train_arr))) < 3:
                    calibrated_model = base_model
                    calibration_method = "not applied: smallest class has fewer than 3 training examples"
                else:
                    calibrated_model = CalibratedClassifierCV(base_model, method="sigmoid", cv=3, n_jobs=2)
                    calibrated_model.fit(X_train_t, y_train_arr)
                    calibration_method = "sigmoid, 3-fold"
                test_probabilities = calibrated_model.predict_proba(X_test_t)
                train_probabilities = calibrated_model.predict_proba(X_train_t)
                state.base_model = base_model
                state.model = calibrated_model
                if multiclass:
                    test_prediction = np.argmax(test_probabilities, axis=1)
                    confidence = np.max(test_probabilities, axis=1)
                    state.metrics = {
                        "multiclass": True,
                        "class_count": state.n_classes,
                        "roc_auc": _multiclass_auc(y_test_arr, test_probabilities),
                        "accuracy": float(accuracy_score(y_test_arr, test_prediction)),
                        "f1_weighted": float(f1_score(y_test_arr, test_prediction, average="weighted", zero_division=0)),
                        "calibration_method": calibration_method,
                        "calibration": [],
                        "prediction_bins": _bin_values(confidence),
                    }
                    state.tuning = {"method": "Optuna TPE", "trials": 6, "objective": "weighted multiclass validation ROC-AUC", "best_params": params}
                else:
                    probability = test_probabilities[:, 1]
                    train_probability = train_probabilities[:, 1]
                    precision, recall, thresholds = precision_recall_curve(y_train_arr, train_probability)
                    f1_values = (2 * precision[:-1] * recall[:-1]) / np.maximum(precision[:-1] + recall[:-1], 1e-12)
                    operating_threshold = float(thresholds[int(np.nanargmax(f1_values))]) if len(thresholds) else 0.5
                    state.metrics = {
                        "roc_auc": float(roc_auc_score(y_test_arr, probability)),
                        "average_precision": float(average_precision_score(y_test_arr, probability)),
                        "f1_at_50": float(f1_score(y_test_arr, probability >= 0.5, zero_division=0)),
                        "operating_threshold": operating_threshold,
                        "f1_at_operating_threshold": float(f1_score(y_test_arr, probability >= operating_threshold, zero_division=0)),
                        "accuracy_at_operating_threshold": float(accuracy_score(y_test_arr, probability >= operating_threshold)),
                        "brier_score": float(brier_score_loss(y_test_arr, probability)),
                        "calibration": _calibration_points(y_test_arr, probability),
                        "prediction_bins": _bin_values(probability),
                    }
                    state.tuning = {"method": "Optuna TPE", "trials": 6, "objective": "validation ROC-AUC", "best_params": params}
                state.reference_rows = X_test.head(3).to_dict(orient="records")
            else:
                y_train_arr = y_train.astype(float).to_numpy()
                y_test_arr = y_test.astype(float).to_numpy()

                def objective(trial: optuna.Trial) -> float:
                    model = XGBRegressor(
                        n_estimators=trial.suggest_int("n_estimators", 80, 220),
                        max_depth=trial.suggest_int("max_depth", 2, 7),
                        learning_rate=trial.suggest_float("learning_rate", 0.02, 0.2, log=True),
                        subsample=trial.suggest_float("subsample", 0.7, 1.0),
                        colsample_bytree=trial.suggest_float("colsample_bytree", 0.7, 1.0),
                        min_child_weight=trial.suggest_int("min_child_weight", 1, 8),
                        reg_lambda=trial.suggest_float("reg_lambda", 0.5, 8.0, log=True),
                        objective="reg:squarederror",
                        tree_method="hist",
                        n_jobs=2,
                        random_state=42,
                    )
                    folds = KFold(n_splits=3, shuffle=True, random_state=42)
                    scores = []
                    for train_idx, valid_idx in folds.split(X_train_t):
                        model.fit(X_train_t[train_idx], y_train_arr[train_idx])
                        scores.append(mean_absolute_error(y_train_arr[valid_idx], model.predict(X_train_t[valid_idx])))
                    return float(np.mean(scores))

                study = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=42))
                study.optimize(objective, n_trials=6, show_progress_bar=False)
                params = study.best_params
                base_model = XGBRegressor(
                    **params,
                    objective="reg:squarederror",
                    tree_method="hist",
                    n_jobs=2,
                    random_state=42,
                )
                base_model.fit(X_train_t, y_train_arr)
                predictions = base_model.predict(X_test_t)
                residuals = y_test_arr - predictions
                interval = float(np.quantile(np.abs(residuals), 0.9))
                state.base_model = base_model
                state.model = base_model
                state.metrics = {
                    "mae": float(mean_absolute_error(y_test_arr, predictions)),
                    "rmse": float(math.sqrt(mean_squared_error(y_test_arr, predictions))),
                    "r2": float(r2_score(y_test_arr, predictions)),
                    "prediction_interval_90": interval,
                    "prediction_bins": _bin_values(predictions),
                    "residual_bins": _bin_values(residuals),
                }
                state.tuning = {"method": "Optuna TPE", "trials": 6, "objective": "validation MAE", "best_params": params}
                state.reference_rows = X_test.head(3).to_dict(orient="records")
            state.preprocessor = preprocessor
            state.feature_names = feature_names
            state.reference_explanations, _ = _shap_summary(state.base_model, X_test_t, state.feature_names)
            with self.lock:
                state.status = "ready"
        except Exception as error:
            with self.lock:
                state.status = "error"
                state.error = f"{type(error).__name__}: {error}"

    def get(self, model_id: str) -> ModelState | None:
        return self.models.get(model_id)

    def get_image(self, model_id: str) -> ImageModelState | None:
        return self.image_model if model_id == self.image_model.model_id else None

    def score_image(self, model_id: str, image_bytes: bytes, filename: str) -> dict[str, Any]:
        image_model = self.get_image(model_id)
        if not image_model:
            raise ValueError("Image model not found")
        return image_model.score(image_bytes, filename)

    def score(self, state: ModelState, rows: list[dict[str, Any]], target_column: str | None) -> dict[str, Any]:
        if state.status != "ready":
            raise RuntimeError(f"Model is {state.status}. Please wait for the local model lab to finish preparing it.")
        if not rows:
            raise ValueError("No CSV rows were supplied.")
        rows = rows[:MAX_SCORE_ROWS]
        frame = _clean_frame(pd.DataFrame(rows))
        missing = [column for column in state.required_columns if column not in frame.columns]
        if missing:
            raise ValueError("Missing required columns: " + ", ".join(missing[:12]))
        X = frame[state.required_columns]
        transformed = state.preprocessor.transform(X)
        if state.kind == "anomaly":
            anomaly_score = -state.model.score_samples(transformed)
            threshold = float(state.metrics.get("anomaly_threshold", np.quantile(anomaly_score, 0.97)))
            predictions = []
            for index in range(len(frame)):
                row = {key: _json_default(value) for key, value in frame.iloc[index].to_dict().items()}
                score = float(anomaly_score[index])
                row.update({"row": index + 1, "prediction": "Review" if score >= threshold else "Typical", "anomaly_score": score, "review_priority": "High" if score >= threshold else "Routine"})
                predictions.append(row)
            global_explanations, local_explanations = _shap_summary(state.base_model, transformed, state.feature_names)
            distribution = _bin_values(anomaly_score)
            return {"predictions": predictions, "metrics": None, "explanations": global_explanations, "local_explanations": local_explanations, "distribution": distribution, "comparison": {"score_distribution": {"reference": state.metrics.get("prediction_bins", []), "uploaded": distribution}, "feature_importance": {"reference": state.reference_explanations, "uploaded": global_explanations}}, "rows_scored": len(frame), "truncated": len(rows) == MAX_SCORE_ROWS}
        if state.kind == "classification":
            probabilities = state.model.predict_proba(transformed)
            multiclass = state.n_classes > 2
            if multiclass:
                prediction_indices = np.argmax(probabilities, axis=1)
                confidence = np.max(probabilities, axis=1)
            else:
                probability = probabilities[:, 1]
                threshold = float(state.metrics.get("operating_threshold", 0.5))
                prediction = (probability >= threshold).astype(int)
            predictions = []
            for index in range(len(frame)):
                row = {key: _json_default(value) for key, value in frame.iloc[index].to_dict().items()}
                if multiclass:
                    class_probabilities = {state.classes[class_index]: float(probabilities[index, class_index]) for class_index in range(state.n_classes)}
                    row.update({"row": index + 1, "prediction": state.classes[int(prediction_indices[index])], "probability": float(confidence[index]), "class_probabilities": class_probabilities, "risk_band": "Higher confidence" if confidence[index] >= 0.6 else "Review"})
                else:
                    row.update({"row": index + 1, "prediction": int(prediction[index]), "probability": float(probability[index]), "risk_band": "High" if probability[index] >= threshold else "Lower"})
                predictions.append(row)
            metrics = None
            if target_column and target_column in frame.columns:
                if multiclass:
                    target_values = frame[target_column].astype("string")
                    mapped = target_values.map({value: index for index, value in enumerate(state.classes)})
                    valid = mapped.notna().to_numpy()
                    y_true = mapped.to_numpy()[valid].astype(int)
                    scored_probabilities = probabilities[valid]
                    scored_prediction = prediction_indices[valid]
                    metrics = {
                        "multiclass": True,
                        "class_count": state.n_classes,
                        "roc_auc": _multiclass_auc(y_true, scored_probabilities),
                        "accuracy": float(accuracy_score(y_true, scored_prediction)),
                        "f1_weighted": float(f1_score(y_true, scored_prediction, average="weighted", zero_division=0)),
                        "calibration": [],
                    }
                else:
                    y_true = pd.to_numeric(frame[target_column], errors="coerce").fillna(0).astype(int).to_numpy()
                    metrics = {
                        "roc_auc": float(roc_auc_score(y_true, probability)) if len(np.unique(y_true)) > 1 else None,
                        "average_precision": float(average_precision_score(y_true, probability)) if y_true.sum() else None,
                        "operating_threshold": threshold,
                        "f1_at_operating_threshold": float(f1_score(y_true, prediction, zero_division=0)),
                        "brier_score": float(brier_score_loss(y_true, probability)),
                        "calibration": _calibration_points(y_true, probability),
                    }
            global_explanations, local_explanations = _shap_summary(state.base_model, transformed, state.feature_names)
            distribution = _bin_values(confidence if multiclass else probability)
            return {"predictions": predictions, "metrics": metrics, "explanations": global_explanations, "local_explanations": local_explanations, "distribution": distribution, "comparison": {"score_distribution": {"reference": state.metrics.get("prediction_bins", []), "uploaded": distribution}, "feature_importance": {"reference": state.reference_explanations, "uploaded": global_explanations}}, "rows_scored": len(frame), "truncated": len(rows) == MAX_SCORE_ROWS}
        prediction = state.model.predict(transformed)
        interval = float(state.metrics.get("prediction_interval_90", 0.0))
        predictions = []
        for index in range(len(frame)):
            row = {key: _json_default(value) for key, value in frame.iloc[index].to_dict().items()}
            row.update({"row": index + 1, "prediction": float(prediction[index]), "lower": float(max(0.0, prediction[index] - interval)), "upper": float(prediction[index] + interval)})
            predictions.append(row)
        metrics = None
        if target_column and target_column in frame.columns:
            y_true = pd.to_numeric(frame[target_column], errors="coerce")
            valid = y_true.notna().to_numpy()
            if valid.any():
                metrics = {"mae": float(mean_absolute_error(y_true.to_numpy()[valid], prediction[valid])), "rmse": float(math.sqrt(mean_squared_error(y_true.to_numpy()[valid], prediction[valid]))), "r2": float(r2_score(y_true.to_numpy()[valid], prediction[valid]))}
        global_explanations, local_explanations = _shap_summary(state.base_model, transformed, state.feature_names)
        distribution = _bin_values(prediction)
        return {"predictions": predictions, "metrics": metrics, "explanations": global_explanations, "local_explanations": local_explanations, "distribution": distribution, "comparison": {"score_distribution": {"reference": state.metrics.get("prediction_bins", []), "uploaded": distribution}, "feature_importance": {"reference": state.reference_explanations, "uploaded": global_explanations}}, "rows_scored": len(frame), "truncated": len(rows) == MAX_SCORE_ROWS}


REGISTRY = ModelRegistry()


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, payload: Any, content_type: str = "application/json") -> None:
        body = payload if isinstance(payload, bytes) else _json_bytes(payload)
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send(204, b"")

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
        if path == "/api/health":
            self._send(200, {"status": "ok", "service": "local-modeling-lab", "models": [state.summary() for state in REGISTRY.models.values()] + [REGISTRY.image_model.summary()]})
            return
        if path == "/api/models":
            self._send(200, {"models": [state.summary() for state in REGISTRY.models.values()] + [REGISTRY.image_model.summary()] + REGISTRY.planned_models})
            return
        parts = path.split("/")
        if len(parts) == 4 and parts[1:3] == ["api", "models"]:
            state = REGISTRY.get(parts[3])
            if state:
                self._send(200, state.summary())
                return
            image_model = REGISTRY.get_image(parts[3])
            if image_model:
                self._send(200, image_model.summary())
                return
        self._send(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
        parts = path.split("/")
        if len(parts) == 5 and parts[1:3] == ["api", "models"] and parts[4] == "image-score":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length > 12_000_000:
                    raise ValueError("Image upload is too large; use an image under 12 MB.")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                encoded = str(payload.get("image_base64", ""))
                if "," in encoded:
                    encoded = encoded.split(",", 1)[1]
                image_bytes = base64.b64decode(encoded, validate=True)
                if not image_bytes:
                    raise ValueError("No image was supplied.")
                result = REGISTRY.score_image(parts[3], image_bytes, str(payload.get("filename", "uploaded-image")))
                self._send(200, result)
            except Exception as error:
                self._send(400, {"error": str(error)})
            return
        if len(parts) != 5 or parts[1:3] != ["api", "models"] or parts[4] != "score":
            self._send(404, {"error": "Not found"})
            return
        state = REGISTRY.get(parts[3])
        if not state:
            self._send(404, {"error": "Model not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            result = REGISTRY.score(state, payload.get("rows", []), payload.get("target_column"))
            self._send(200, result)
        except Exception as error:
            self._send(400, {"error": str(error)})

    def log_message(self, format: str, *args: Any) -> None:
        print(f"[modeling-api] {format % args}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=4200)
    args = parser.parse_args()
    REGISTRY.start()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Local modelling API listening at http://127.0.0.1:{args.port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
