"""Read-only adapter for the project's border95 release. No training code is imported."""

import hashlib
import json
from pathlib import Path
from typing import Protocol, get_args

from PIL import Image

from .schemas import VERSION, Inconclusive, Label, ModelMetadata, Screening, Simulation

ARTIFACTS = {
    "nail_borders.npz": "70c1decfd5aefab5b55a595eb6856deeb53812331a79ec1240e1a82bb1bcfa34",
    "nail_grouped.keras": "d40807608071b85e96f41dde7eda32ae6ed23b7ed4d18c7bf127ac96ffe04cac",
    "nail_health_labels.json": "5a433f580a364b9a8e8130b1e5985d3e90cc67643ed88e7c1d07a8f861c3a3f9",
    ".keras-cache/onnx/dinov2-small.onnx": "6266c3cd72db6953cecdcbfeab9422a9f783d96f1a4e296ba70ffbac43b54a18",
    ".keras-cache/onnx/dinov3/model.onnx": "bb75e9e30ff382ecdbd150266445ab41272be4acc85fd3563218dd89781e36da",
    ".keras-cache/onnx/dinov3/model.onnx_data": "1eff0bb9f4fdef831ca61c8bc2b5c88d8cc21ef4756d3b483d9b9c15d8d5d27f",
    ".keras-cache/onnx/dinobase/model_quantized.onnx": "b746a7237f72ae08349d59fe688b39fb02d766cafe4901c5cf74220624501357",
    ".keras-cache/onnx/dinobase/model_quantized.onnx_data": "ab851638488657a9511f23ac9d3352655994672abcb16b23dee730755ae1838b",
}


class ModelInferencePort(Protocol):
    metadata: ModelMetadata

    def predict(self, photo: Image.Image) -> Screening | Inconclusive | Simulation: ...


class MockAdapter:
    metadata = ModelMetadata(status="simulation", version="mock-v1", labels=[])

    def predict(self, photo: Image.Image) -> Simulation:
        return Simulation()


class BorderModel:
    def __init__(self, directory: Path):
        for name, digest in ARTIFACTS.items():
            with (directory / name).open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != digest:
                    raise ValueError("Unexpected artifact digest")

        import os

        os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")
        os.environ.setdefault("TF_NUM_INTEROP_THREADS", "1")
        os.environ.setdefault("TF_NUM_INTRAOP_THREADS", "2")
        import numpy as np
        import onnxruntime as ort
        import tensorflow as tf

        labels = json.loads((directory / "nail_health_labels.json").read_bytes())
        if labels != list(get_args(Label)):
            raise ValueError("Unexpected label order")
        self.metadata = ModelMetadata(status="ready", version=VERSION, labels=labels)
        with np.load(directory / "nail_borders.npz", allow_pickle=False) as archive:
            self.head = dict(archive)
        self.original = tf.keras.models.load_model(
            directory / "nail_grouped.keras", compile=False, safe_mode=True
        )
        self.dense = tf.keras.Model(
            self.original.inputs, self.original.layers[-1].input
        )
        options = ort.SessionOptions()
        options.intra_op_num_threads = 3
        options.inter_op_num_threads = 1
        filenames = {
            "dino": "dinov2-small.onnx",
            "dinov3": "dinov3/model.onnx",
            "dinobase": "dinobase/model_quantized.onnx",
        }
        self.encoders = {
            kind: ort.InferenceSession(
                str(directory / ".keras-cache/onnx" / name),
                options,
                providers=["CPUExecutionProvider"],
            )
            for kind, name in filenames.items()
        }

    def predict(self, photo: Image.Image) -> Screening | Inconclusive:
        import numpy as np
        from scipy.special import softmax

        def resize(image):
            return np.asarray(
                image.resize((224, 224), Image.Resampling.BILINEAR), dtype="float32"
            )[None]

        # Match border95/border_features.py, including its black-padding limits.
        def bounds(mask):
            indices = np.flatnonzero(mask >= 0.82)
            size = len(mask)
            if len(indices) < size // 3:
                return 0, size
            return min(int(indices[0]), size // 4), max(
                int(indices[-1]) + 1, size - size // 4
            )

        visible = np.asarray(photo).max(axis=2) > 18
        left, right = bounds(visible.mean(axis=0))
        top, bottom = bounds(visible.mean(axis=1))
        batch = resize(photo.crop((left, top, right, bottom)))
        original = np.asarray(self.original(resize(photo), training=False))
        raw = {"dense": np.asarray(self.dense(batch, training=False))}
        normalized = (
            batch / 255 - np.array([0.485, 0.456, 0.406], dtype="float32")
        ) / np.array([0.229, 0.224, 0.225], dtype="float32")
        nchw = np.ascontiguousarray(normalized.transpose(0, 3, 1, 2))
        for kind, model in self.encoders.items():
            names = ["last_hidden_state"] if kind == "dinobase" else None
            outputs = model.run(names, {model.get_inputs()[0].name: nchw})
            tokens = next(item for item in outputs if item.ndim == 3)
            start = 1 if kind == "dino" else 5
            raw[kind] = np.concatenate(
                (tokens[:, 0], tokens[:, start:].mean(axis=1)), axis=1
            )
        head = self.head
        blocks = []
        for kind in head["kinds"].tolist():
            z = (raw[kind] - head[kind + "_mean"]) / head[kind + "_scale"]
            blocks.append(
                z / np.maximum(np.linalg.norm(z, axis=1, keepdims=True), 1e-8)
            )
        z = np.concatenate(blocks, axis=1) / np.sqrt(np.float32(len(blocks)))
        # The pinned deployment uses the linear (gamma=0) head.
        features = z * np.sqrt(np.float32(z.shape[1]))
        blend = float(head["blend"])
        scores = (1 - blend) * softmax(
            features @ head["coef"].T + head["bias"], axis=1
        ) + blend * original
        if (
            scores.shape != (1, len(self.metadata.labels))
            or not np.isfinite(scores).all()
            or not np.isclose(scores.sum(), 1)
        ):
            raise ValueError("Invalid model output")
        return interpret_scores(scores[0].tolist(), self.metadata.labels)


def interpret_scores(
    scores: list[float], labels: list[str]
) -> Screening | Inconclusive:
    best = max(scores)
    if scores.count(best) > 1:
        return Inconclusive()
    return Screening(label=labels[scores.index(best)], score=best)
