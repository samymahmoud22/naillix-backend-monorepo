import asyncio
import hmac
import math
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .inference import BorderModel, MockAdapter, ModelInferencePort
from .quality_gate import InvalidPhoto, decode_photo
from .schemas import MAX_BYTES, InferenceRequest, InferenceResponse, ModelMetadata

MEDICAL_DISCLAIMER = "AI-generated results are informational and do not replace professional medical advice."
BLOCKED = ModelMetadata(status="BLOCKED_MODEL_REQUIRED", labels=[], version=None)


def load_model() -> ModelInferencePort | None:
    timeout = float(os.getenv("AI_SERVICE_TIMEOUT_MS", "15000"))
    focus = float(os.getenv("AI_FOCUS_MIN_VARIANCE") or 0)
    if not 1 <= timeout <= 120000 or not math.isfinite(focus) or focus < 0:
        raise ValueError("Invalid inference timeout or focus configuration")
    mode = os.getenv("AI_MODEL_MODE", "real")
    if mode == "mock" and os.getenv("NODE_ENV") in ("development", "test"):
        return MockAdapter()
    directory = os.getenv("AI_MODEL_DIR")
    if mode == "real" and directory:
        try:
            from PIL import Image

            model = BorderModel(Path(directory))
            # Verify all native runtimes and initialize kernels before advertising readiness.
            model.predict(Image.linear_gradient("L").convert("RGB"))
            return model
        except (ImportError, OSError, RuntimeError, ValueError):
            return None
    return None


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.model = load_model()
    app.state.pool = ThreadPoolExecutor(max_workers=1)
    app.state.busy = False
    yield
    app.state.pool.shutdown(wait=True, cancel_futures=True)


app = FastAPI(
    title="Naillix internal inference", lifespan=lifespan, docs_url=None, redoc_url=None
)
app.state.model = None


def metadata() -> ModelMetadata:
    return app.state.model.metadata if app.state.model else BLOCKED


def authenticate(x_internal_api_key: str = Header(default="")):
    key = os.getenv("AI_SERVICE_API_KEY", "")
    if not key or not hmac.compare_digest(key.encode(), x_internal_api_key.encode()):
        raise HTTPException(401, "Internal authentication required")


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    model_status: str
    disclaimer: str
    timestamp: datetime


@app.get("/health")
def health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        service="naillix-ai-service",
        version="0.1.0",
        model_status=metadata().status,
        disclaimer=MEDICAL_DISCLAIMER,
        timestamp=datetime.now(UTC),
    )


@app.get("/ready", response_model=ModelMetadata)
def ready():
    state = metadata()
    return JSONResponse(
        state.model_dump(),
        status_code=200 if app.state.model and os.getenv("AI_SERVICE_API_KEY") else 503,
    )


@app.get("/internal/model", dependencies=[Depends(authenticate)])
def model_metadata() -> ModelMetadata:
    return metadata()


@app.post(
    "/internal/inference",
    dependencies=[Depends(authenticate)],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/octet-stream": {
                    "schema": {"type": "string", "format": "binary"}
                }
            },
        }
    },
)
async def inference(
    request: Request, x_request_id: Annotated[UUID, Header()]
) -> InferenceResponse:
    if app.state.model is None:
        raise HTTPException(503, "BLOCKED_MODEL_REQUIRED")
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "Expected binary image")
    if app.state.busy:
        raise HTTPException(429, "Inference busy")
    app.state.busy = True
    work = None
    try:
        data = bytearray()
        async with asyncio.timeout(
            float(os.getenv("AI_SERVICE_TIMEOUT_MS", "15000")) / 1000
        ):
            async for chunk in request.stream():
                if len(data) + len(chunk) > MAX_BYTES:
                    raise HTTPException(413, "Image exceeds size limit")
                data.extend(chunk)
            if not data:
                raise HTTPException(422, "Empty image")
            payload = InferenceRequest(correlation_id=x_request_id, image=bytes(data))

            def run():
                with decode_photo(payload.image) as photo:
                    return InferenceResponse(
                        correlation_id=payload.correlation_id,
                        result=app.state.model.predict(photo),
                    )

            work = asyncio.get_running_loop().run_in_executor(app.state.pool, run)
            return await asyncio.shield(work)
    except TimeoutError:
        raise HTTPException(504, "Inference timed out") from None
    except InvalidPhoto:
        raise HTTPException(
            422, "Retake the photo with the nail visible and in focus"
        ) from None
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 -- sanitize native model/runtime failures at the API boundary
        raise HTTPException(502, "Inference unavailable") from None
    finally:
        if work is None or work.done():
            app.state.busy = False
        else:

            def release(future):
                future.exception()
                app.state.busy = False

            work.add_done_callback(release)
