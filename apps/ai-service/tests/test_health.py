"""Pytest suite for Naillix AI Inference Service skeleton."""

from fastapi.testclient import TestClient
from app.main import MEDICAL_DISCLAIMER, app

client = TestClient(app)


def test_health_endpoint_returns_200() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "naillix-ai-service"
    assert body["version"] == "0.1.0"
    assert body["model_status"] == "pending_phase_07"
    assert body["disclaimer"] == MEDICAL_DISCLAIMER
    assert "timestamp" in body
