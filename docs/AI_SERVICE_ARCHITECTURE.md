# Internal inference service

NestJS owns authentication, storage, scheduling and reports. A BullMQ worker retrieves one sanitized object at a time from private S3. FastAPI receives only image bytes and a scan correlation UUID. It holds the model in memory across requests.

| Internal route | Contract |
| --- | --- |
| GET /health | Process liveness and model status. |
| GET /ready | Returns 200 for a loaded adapter and configured key. Returns 503 when unavailable. The simulation status is explicit. |
| GET /internal/model | Requires X-Internal-Api-Key. Returns readiness, model version and label order. |
| POST /internal/inference | Requires the same key, X-Request-Id UUID and application/octet-stream. Body carries one bounded JPEG or PNG. Returns correlation_id and a discriminated result. |

A screening contains kind, model_version, label and a finite score from 0 to 1. An inconclusive result carries a reason and version. A simulation contains only its kind and mock version. Invalid bytes return 422, excessive size 413, overlapping calls 429, missing model 503 and timeout 504. The deadline includes body transfer and model execution. A timed-out native kernel retains its worker slot until it actually exits. Persistent native runtime hangs require a process restart. Metadata and images stay off request logs.

For a real local deployment place the verified artifact directory in AI_MODEL_DIR and set a private AI_SERVICE_API_KEY shared by both services. Run:

```powershell
docker compose -f docker-compose.yml -f docker-compose.model.yml up -d --build ai-service
```

The overlay installs requirements-model.txt and binds the release directory read-only. The base image installs only the lightweight dependencies. For native execution install requirements-model.txt in a compatible Python environment, configure AI_MODEL_DIR, AI_MODEL_MODE=real and the shared key in the root .env, and run `python -m uvicorn app.main:app --env-file ../../.env --host 127.0.0.1 --port 8000` from apps/ai-service. Local Compose publishes on loopback. Use a private authenticated TLS service endpoint or encrypted mesh across hosts. Configure keys independently of source control.

Explicit development simulation requires AI_MODEL_MODE=mock and NODE_ENV=development or test. Keep real credentials outside the examples. The API readiness response reports the separate AI dependency state so an inference outage can coexist with working patient and doctor features.
