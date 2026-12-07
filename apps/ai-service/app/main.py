"""Naillix AI Inference Microservice — Phase 01 Skeleton."""

from datetime import datetime, timezone
from fastapi import FastAPI
from pydantic import BaseModel

MEDICAL_DISCLAIMER = (
    "AI-generated results are informational and do not replace professional medical advice."
)


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    model_status: str
    disclaimer: str
    timestamp: str


app = FastAPI(
    title="Naillix AI Inference Service",
    description=(
        "Internal FastAPI microservice for nail image quality gating and AI condition analysis. "
        f"{MEDICAL_DISCLAIMER}"
    ),
    version="0.1.0",
)


@app.get("/health", response_model=HealthResponse, tags=["Health"])
def get_health() -> HealthResponse:
    """Liveness and skeleton readiness endpoint."""
    return HealthResponse(
        status="ok",
        service="naillix-ai-service",
        version="0.1.0",
        model_status="pending_phase_07",
        disclaimer=MEDICAL_DISCLAIMER,
        timestamp=datetime.now(timezone.utc).isoformat(),
    )
