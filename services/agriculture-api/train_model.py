"""Train the reviewed agriculture image model from the private processed manifest."""

from __future__ import annotations

import argparse
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, classification_report, f1_score, log_loss
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from app import features


def load_features(frame: pd.DataFrame, model_root: Path) -> tuple[np.ndarray, np.ndarray, pd.DataFrame]:
    values: list[np.ndarray] = []
    labels: list[str] = []
    usable_rows: list[int] = []
    for index, row in frame.iterrows():
        image_path = model_root / str(row["image_path"])
        if not image_path.exists():
            continue
        try:
            values.append(features(image_path.read_bytes())[0])
            labels.append(str(row["label"]))
            usable_rows.append(index)
        except Exception:
            continue
    return np.asarray(values, dtype=np.float32), np.asarray(labels), frame.loc[usable_rows].copy()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--model-root", required=True, type=Path)
    parser.add_argument("--output", default="agriculture_crop_baseline.joblib", type=Path)
    args = parser.parse_args()

    frame = pd.read_csv(args.manifest)
    if "eligible_for_training" in frame:
        frame = frame[frame["eligible_for_training"].astype(bool)].copy()
    X, y, usable = load_features(frame, args.model_root.resolve())
    if len(np.unique(y)) < 2:
        raise ValueError("The processed manifest contains fewer than two usable classes")
    train_mask = usable["split"].eq("train").to_numpy()
    test_mask = usable["split"].eq("test").to_numpy()
    if train_mask.sum() == 0 or test_mask.sum() == 0:
        raise ValueError("Processed manifest must contain both train and test rows")
    X_train, y_train = X[train_mask], y[train_mask]
    X_test, y_test = X[test_mask], y[test_mask]

    model = Pipeline([
        ("scale", StandardScaler()),
        ("classifier", ExtraTreesClassifier(n_estimators=350, class_weight="balanced", n_jobs=-1, random_state=42)),
    ])
    model.fit(X_train, y_train)
    predictions = model.predict(X_test)
    probabilities = model.predict_proba(X_test)
    class_names = model.classes_.tolist()
    metrics = {
        "accuracy": float(accuracy_score(y_test, predictions)),
        "f1_macro": float(f1_score(y_test, predictions, average="macro", zero_division=0)),
        "f1_weighted": float(f1_score(y_test, predictions, average="weighted", zero_division=0)),
        "log_loss": float(log_loss(y_test, probabilities, labels=class_names)),
        "class_count": len(class_names),
        "train_rows": int(len(y_train)),
        "test_rows": int(len(y_test)),
        "feature_version": "hog64-colour-v2",
        "model_type": "balanced ExtraTrees image classifier",
        "calibration_method": "tree ensemble probabilities; calibration review required for operational use",
        "classification_report": classification_report(y_test, predictions, labels=class_names, output_dict=True, zero_division=0),
    }
    bundle = {
        "model": model,
        "classes": class_names,
        "metrics": metrics,
        "training_rows": int(len(y_train)),
        "test_rows": int(len(y_test)),
        "manifest": str(args.manifest),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(bundle, args.output, compress=3)
    print(f"Saved {args.output} with {len(y_train)} training images, {len(y_test)} test images and {len(class_names)} classes")
    print(f"Holdout accuracy={metrics['accuracy']:.3f}; macro_f1={metrics['f1_macro']:.3f}; log_loss={metrics['log_loss']:.3f}")


if __name__ == "__main__":
    main()
