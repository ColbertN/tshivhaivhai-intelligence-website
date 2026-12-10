"""Small, local PV-segmentation inference service for the Solar Intelligence demo.

This module deliberately does not turn a map tile into a property-level solar
claim. It runs the trained baseline only on an image explicitly supplied by a
user, and returns the mask plus clearly labelled experimental measurements.
"""

from __future__ import annotations

import base64
import io
import math
import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
CHECKPOINT_PATH = PROJECT_ROOT / "models" / "solar_pv_unet_baseline_cpu.pt"
_MODEL = None
_MODEL_ERROR = None


def _load_dependencies():
    import numpy as np
    import torch
    from PIL import Image
    from torch import nn

    return np, torch, Image, nn


def _build_model(nn, base_channels):
    import torch

    class DoubleConv(nn.Module):
        def __init__(self, in_channels, out_channels):
            super().__init__()
            self.layers = nn.Sequential(
                nn.Conv2d(in_channels, out_channels, 3, padding=1, bias=False),
                nn.BatchNorm2d(out_channels),
                nn.ReLU(inplace=True),
                nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False),
                nn.BatchNorm2d(out_channels),
                nn.ReLU(inplace=True),
            )

        def forward(self, x):
            return self.layers(x)

    class SmallUNet(nn.Module):
        def __init__(self, channels):
            super().__init__()
            self.pool = nn.MaxPool2d(2)
            self.down1 = DoubleConv(3, channels)
            self.down2 = DoubleConv(channels, channels * 2)
            self.down3 = DoubleConv(channels * 2, channels * 4)
            self.bridge = DoubleConv(channels * 4, channels * 8)
            self.up3 = nn.ConvTranspose2d(channels * 8, channels * 4, 2, stride=2)
            self.conv3 = DoubleConv(channels * 8, channels * 4)
            self.up2 = nn.ConvTranspose2d(channels * 4, channels * 2, 2, stride=2)
            self.conv2 = DoubleConv(channels * 4, channels * 2)
            self.up1 = nn.ConvTranspose2d(channels * 2, channels, 2, stride=2)
            self.conv1 = DoubleConv(channels * 2, channels)
            self.output = nn.Conv2d(channels, 1, 1)

        def forward(self, x):
            first = self.down1(x)
            second = self.down2(self.pool(first))
            third = self.down3(self.pool(second))
            bridge = self.bridge(self.pool(third))
            value = self.up3(bridge)
            value = self.conv3(torch.cat([value, third], dim=1))
            value = self.up2(value)
            value = self.conv2(torch.cat([value, second], dim=1))
            value = self.up1(value)
            value = self.conv1(torch.cat([value, first], dim=1))
            return self.output(value)

    return SmallUNet(base_channels)


def _model_instance():
    global _MODEL, _MODEL_ERROR
    if _MODEL is not None:
        return _MODEL
    if _MODEL_ERROR is not None:
        return None
    if not CHECKPOINT_PATH.exists():
        _MODEL_ERROR = "The trained baseline checkpoint is not present."
        return None
    try:
        _, torch, _, nn = _load_dependencies()
        # This is a locally generated checkpoint, not an untrusted download.
        # PyTorch 2.6+ defaults to weights_only=True, which rejects the pathlib
        # metadata saved by our training script.
        # The checkpoint was originally created on Windows and may contain a
        # pathlib.WindowsPath in its metadata. Render runs Linux, where
        # unpickling that concrete path class raises before model loading.
        import pathlib
        original_windows_path = pathlib.WindowsPath
        if os.name != "nt":
            pathlib.WindowsPath = pathlib.PosixPath
        try:
            try:
                payload = torch.load(CHECKPOINT_PATH, map_location="cpu", weights_only=False)
            except TypeError:  # Compatibility with older PyTorch versions.
                payload = torch.load(CHECKPOINT_PATH, map_location="cpu")
        finally:
            pathlib.WindowsPath = original_windows_path
        config = payload.get("config", {})
        base_channels = int(config.get("base_channels", 8))
        model = _build_model(nn, base_channels)
        model.load_state_dict(payload["model_state"])
        model.eval()
        _MODEL = {
            "model": model,
            "torch": torch,
            "image_size": int(config.get("image_size", 128)),
            "config": config,
        }
    except Exception as error:  # pragma: no cover - environment-specific import/load errors
        _MODEL_ERROR = str(error)
        return None
    return _MODEL


def status():
    dependencies = True
    dependency_error = None
    try:
        _load_dependencies()
    except Exception as error:  # pragma: no cover - depends on installation
        dependencies = False
        dependency_error = str(error)
    loaded = _model_instance() if dependencies else None
    return {
        "status": "ready" if loaded else "not_ready",
        "task": "photovoltaic panel segmentation",
        "model": "Small U-Net baseline",
        "checkpoint": CHECKPOINT_PATH.name,
        "checkpoint_exists": CHECKPOINT_PATH.exists(),
        "dependencies_available": dependencies,
        "dependency_error": dependency_error,
        "load_error": _MODEL_ERROR,
        "scope": "BDAPPV IGN training baseline; not Gauteng validated",
        "prediction_policy": "Experimental image-level mask only; not a verified property observation.",
    }


def _decode_image(value):
    _, _, Image, _ = _load_dependencies()
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Provide an image as a data URL or base64 string.")
    encoded = value.split(",", 1)[1] if value.startswith("data:") and "," in value else value
    try:
        raw = base64.b64decode(encoded, validate=True)
    except Exception as error:
        raise ValueError("The image payload is not valid base64.") from error
    if len(raw) > 12 * 1024 * 1024:
        raise ValueError("The image is too large. Use an image smaller than 12 MB.")
    try:
        image = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception as error:
        raise ValueError("The uploaded file is not a readable image.") from error
    return image


def predict(value, threshold=0.5):
    np, torch, Image, _ = _load_dependencies()
    runtime = _model_instance()
    if runtime is None:
        raise RuntimeError(status().get("load_error") or "The PV model is not ready.")
    image = _decode_image(value)
    original_width, original_height = image.size
    image_size = runtime["image_size"]
    resized = image.resize((image_size, image_size), Image.Resampling.BILINEAR)
    array = np.asarray(resized, dtype=np.float32) / 255.0
    tensor = torch.from_numpy(array.transpose(2, 0, 1)).unsqueeze(0)
    with torch.no_grad():
        probabilities = torch.sigmoid(runtime["model"](tensor))[0, 0].cpu().numpy()
    mask = probabilities >= float(threshold)
    mask_image = Image.fromarray((mask.astype(np.uint8) * 255), mode="L")
    mask_image = mask_image.resize((original_width, original_height), Image.Resampling.NEAREST)
    output = io.BytesIO()
    mask_image.save(output, format="PNG", optimize=True)
    positive_fraction = float(mask.mean())
    mean_positive_probability = float(probabilities[mask].mean()) if mask.any() else 0.0
    max_probability = float(probabilities.max())
    return {
        "status": "ok",
        "task": "photovoltaic panel segmentation",
        "input": {"width": original_width, "height": original_height},
        "prediction": {
            "pv_detected": bool(mask.any()),
            "mask_area_fraction": round(positive_fraction, 6),
            "experimental_score": round(mean_positive_probability or max_probability, 4),
            "max_probability": round(max_probability, 4),
            "threshold": float(threshold),
        },
        "mask_png_base64": "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii"),
        "model": status(),
        "warning": "This is an experimental image-level result from a BDAPPV IGN baseline. It is not a Gauteng property label, panel count, capacity, or proof of installation.",
    }
