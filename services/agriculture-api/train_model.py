"""Train the public agriculture baseline artifact from the private local archive."""

from __future__ import annotations

import argparse
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from app import features


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-root", required=True, type=Path)
    parser.add_argument("--output", default="agriculture_crop_baseline.joblib", type=Path)
    args = parser.parse_args()
    labels = pd.read_csv(args.data_root / "Crop_details.csv")
    X, y = [], []
    for row in labels.itertuples(index=False):
        image_path = args.data_root / str(row.path)
        if image_path.exists():
            X.append(features(image_path.read_bytes())[0])
            y.append(str(row.crop))
    X_train, _, y_train, _ = train_test_split(np.asarray(X), np.asarray(y), test_size=0.2, random_state=42, stratify=y)
    model = Pipeline([
        ("scale", StandardScaler()),
        ("classifier", LogisticRegression(max_iter=350, C=1.5, random_state=42)),
    ])
    model.fit(X_train, y_train)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, args.output, compress=3)
    print(f"Saved {args.output} with {len(y)} labelled images and classes {sorted(set(y))}")


if __name__ == "__main__":
    main()
