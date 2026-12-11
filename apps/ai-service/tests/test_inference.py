import io
import time
from uuid import uuid4

import pytest
from app.inference import BorderModel, MockAdapter, interpret_scores
from app.main import app
from app.schemas import MAX_BYTES, Screening
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("AI_MODEL_MODE", "mock")
    monkeypatch.setenv("AI_SERVICE_API_KEY", "phase07-synthetic-key")
    with TestClient(app) as client:
        yield client


def photo(fmt="PNG"):
    buf = io.BytesIO()
    Image.linear_gradient("L").save(buf, format=fmt)
    return buf.getvalue()


def headers():
    return {
        "X-Internal-Api-Key": "phase07-synthetic-key",
        "X-Request-Id": str(uuid4()),
        "Content-Type": "application/octet-stream",
    }


def test_metadata(client):
    assert client.get("/internal/model", headers=headers()).json() == {
        "status": "simulation",
        "labels": [],
        "version": "mock-v1",
    }
    assert client.get("/ready").status_code == 200


def test_authentication(client):
    assert client.get("/internal/model").status_code == 401
    assert client.post("/internal/inference", content=b"").status_code == 401


@pytest.mark.parametrize("fmt", ["JPEG", "PNG"])
def test_deterministic_simulation(client, fmt):
    h = headers()
    body = client.post("/internal/inference", headers=h, content=photo(fmt)).json()
    assert body == {
        "correlation_id": h["X-Request-Id"],
        "result": {"kind": "simulation", "model_version": "mock-v1"},
    }


@pytest.mark.parametrize("bad", [b"", b"garbage", b"\x89PNG\r\n", photo("GIF")])
def test_invalid_bytes(client, bad):
    assert (
        client.post("/internal/inference", headers=headers(), content=bad).status_code
        == 422
    )


def test_over_size(client):
    assert (
        client.post(
            "/internal/inference", headers=headers(), content=b"x" * (MAX_BYTES + 1)
        ).status_code
        == 413
    )


def test_no_visual_signal(client):
    buf = io.BytesIO()
    Image.new("RGB", (16, 16)).save(buf, format="PNG")
    assert (
        client.post(
            "/internal/inference", headers=headers(), content=buf.getvalue()
        ).status_code
        == 422
    )


def test_configured_focus_gate_rejects_low_detail_synthetic_image(client, monkeypatch):
    monkeypatch.setenv("AI_FOCUS_MIN_VARIANCE", "10")
    assert (
        client.post(
            "/internal/inference", headers=headers(), content=photo()
        ).status_code
        == 422
    )


def test_invalid_request_metadata(client):
    assert (
        client.post(
            "/internal/inference",
            headers={**headers(), "X-Request-Id": "invalid"},
            content=photo(),
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/internal/inference",
            headers={**headers(), "Content-Type": "text/plain"},
            content=photo(),
        ).status_code
        == 415
    )


@pytest.mark.parametrize("env,mode", [("production", "mock"), ("development", "real")])
def test_unavailable_model(monkeypatch, env, mode):
    monkeypatch.setenv("NODE_ENV", env)
    monkeypatch.setenv("AI_MODEL_MODE", mode)
    monkeypatch.delenv("AI_MODEL_DIR", raising=False)
    monkeypatch.setenv("AI_SERVICE_API_KEY", headers()["X-Internal-Api-Key"])
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200
        assert client.get("/ready").status_code == 503
        assert (
            client.post(
                "/internal/inference", headers=headers(), content=photo()
            ).json()["detail"]
            == "BLOCKED_MODEL_REQUIRED"
        )


def test_hashes_checked_before_loading(tmp_path):
    (tmp_path / "nail_borders.npz").write_bytes(b"wrong artifact")
    with pytest.raises(ValueError, match="digest"):
        BorderModel(tmp_path)


def test_ambiguous_output_has_no_class_or_score():
    result = interpret_scores([0.5, 0.5], ["Healthy_Nail", "pitting"])
    assert result.model_dump() == {
        "kind": "inconclusive",
        "model_version": "border95-70c1decfd5ae",
        "reason": "ambiguous_scores",
    }


def test_output_validation():
    with pytest.raises(ValidationError):
        Screening(label="unrecognized", score=0.5)
    with pytest.raises(ValidationError):
        Screening(label="Healthy_Nail", score=float("nan"))


def test_timeout_holds_capacity_until_compute_finishes(client, monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TIMEOUT_MS", "20")

    def slow(self, image):
        time.sleep(0.2)
        return original(self, image)

    original = MockAdapter.predict
    monkeypatch.setattr(MockAdapter, "predict", slow)
    assert (
        client.post(
            "/internal/inference", headers=headers(), content=photo()
        ).status_code
        == 504
    )
    assert (
        client.post(
            "/internal/inference", headers=headers(), content=photo()
        ).status_code
        == 429
    )
