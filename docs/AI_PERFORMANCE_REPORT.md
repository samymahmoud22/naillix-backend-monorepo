# AI Inference Performance & Model Verification Report — Phase 17

- **Approved Local Model Artifact:** `border95-70c1decfd5ae` (`AI_MODEL_DIR="D:/project gradution/smart-nail/ai-model"`), verified in Phase 07/13.
- **FastAPI Pytest Suite (`apps/ai-service`):** **19/19 tests PASS** in **2.28 s** (1 Starlette `TestClient` deprecation warning). Covers `/health`, `/ready`, `/infer` auth key rejection, malformed/corrupt/oversized/flat/low-focus image quality gates, and inference schema validation.
- **Docker Model Container Note:** `docker-compose.model.yml` binds `${AI_MODEL_DIR}` read-only to `/models` inside `naillix-ai-service`; on this Windows host, local `.env` sets `AI_MODEL_DIR` to a host Windows path while container runtime requires `/models` inside the container (must be passed explicitly as container env `AI_MODEL_DIR=/models` in Phase 18 production Compose).
- **Clinical Accuracy Disclaimer:** Inference latency and test pass status do **not** establish clinical accuracy or diagnostic safety; clinical validation (`BLK-07`) remains an open release blocker.
