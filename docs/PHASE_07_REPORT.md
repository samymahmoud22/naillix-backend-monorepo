# Phase 07 implementation report

Date: 2026-12-12. Baseline: db35f39. The patient scanning infrastructure and integration with the project's trained border95 release are implemented. Clinical quality thresholds, clinical validation and final commercial policy remain open.

## Delivered workflow

NestJS accepts an atomic multipart submission or a draft followed by image uploads and submission. Patients can poll status, view history and previews, access entitled full results, download a real screening PDF, and soft-delete scans. The seven operations appear in the compiled API's Swagger document, which contains 46 distinct paths and 54 HTTP operations. See the [public API and manual walkthrough](AI_SCANNING_MODULE.md).

PostgreSQL owns processing state, submission deduplication, image ownership, access records and the validated report. The fourth migration makes the existing clinical category nullable and adds technical processing fields to NailScan. It preserves existing clinical values. The patient/key unique index covers concurrent duplicate creation. The processing-state/lease index serves recovery. Existing ScanImage, ScanReview, consultation, subscription and audit tables serve their original roles. See the [state transitions](AI_INFERENCE_FLOW.md).

MinIO holds sanitized JPEG and PNG objects under random owner-scoped keys. The worker passes a single sanitized image per internal request and retains per-image predictions. The patient's symptoms, note and genetic flag stay in NestJS/PostgreSQL. A verified Pro doctor needs a matching booked consultation or existing review relationship. Unlinked doctors and other patients receive 404. See the [medical safety controls](AI_MEDICAL_SAFETY.md).

## Model status and checks

The companion workspace contains the deployed head, encoders, weights, labels, preprocessing source and evaluation results. Eight release hashes are verified before loading. The native CPU runtime loaded TensorFlow and ONNX Runtime and passed its startup probe. The loaded version was `border95-70c1decfd5ae`. The worker persisted real screening results and served an entitlement-protected PDF from synthetic input. Missing weights or unsupported setup produce BLOCKED_MODEL_REQUIRED. Explicit development/test simulation stays separately identified.

Two independent synthetic images, a gradient and deterministic noise, were processed by both the new internal HTTP endpoint and the companion project's original border95 predictor. The top label matched on both. The absolute difference in the winning score was zero on both. These two checks establish limited implementation parity. They provide no estimate of clinical performance.

A cold CPU run exceeded the 15-second inference budget. The adapter configures bounded TensorFlow threading and uses a startup image to warm the kernels before readiness. One subsequent single-image request took about 2.1 seconds on this machine. Load testing and the production latency distribution remain unmeasured. See the [release and preprocessing details](AI_MODEL_INTEGRATION.md).

## Validation

| Suite | Phase 06 | Current passing tests |
| --- | ---: | ---: |
| NestJS unit | 47 | 56 |
| PostgreSQL / storage / worker integration | 12 | 17 |
| NestJS E2E | 23 | 31 |
| FastAPI pytest | 1 | 19 |
| **Total distinct tests** | **83** | **123** |

The scan E2E suite runs against a controlled HTTP contract by default so it can force a retry. SCAN_TEST_AI_URL switches it to the actual private service. Repeat runs and parity probes are excluded from the distinct-test total. Security cases cover signed and unsigned image requests, mismatched MIME, content/size/count validation, cumulative limits under concurrency, foreign patient access, verified doctor scope, soft deletion, entitlement enforcement and audit events. The PostgreSQL suite checks expired leases, competing consumers, late writes after deletion and exhausted retries. Pytest exercises readiness, authentication, response constraints, synthetic quality failures, model integrity, deadline handling and simulation isolation. The existing health test now checks the new blocked-state contract.

Prisma validate and generate passed. Migration deployment and a Prisma schema diff on naillix_test showed the schema matched. The additive migration was then applied to naillix_dev with migrate deploy. Neither database was reset. Tests used naillix_test, Redis DB 1 and the naillix-test-media bucket. Compiled application startup verified live PostgreSQL, Redis, private storage and real FastAPI readiness. Swagger listed all seven scan operations. An unauthenticated history request returned 401. Lint, typecheck and build passed. The Python test client emits a Starlette dependency deprecation warning.

The full E2E suite also ran against the native trained service. Its scan workflow downloaded and checked the PDF signature. One earlier run during concurrent image building exceeded the existing five-second doctor verification test timeout. The subsequent complete real-service run passed all 31 tests with the original timeout and assertions.

Docker built both the API and the lightweight FastAPI image. The packaged API started with its production-only dependency set and passed readiness against PostgreSQL, Redis, MinIO and the native trained service. The model-enabled Compose overlay passed configuration validation. The trained-model execution measurements above used the native Python runtime. No model-enabled container benchmark was performed.

## Open decisions and scope

- **PEND-07** covers clinically approved capture-quality thresholds, uncertainty calibration, independent clinical validation and mapping to the app's triage categories. New classifications leave the clinical status unset. The release cannot verify nail presence.
- **PEND-03** covers the final unified client policy. Trusted server configuration currently selects mobile (three) or web (ten). Each scan retains its selected limit.
- **PEND-01** covers final monetization. A stored unlock or an in-period Plus subscription permits a full patient report. A cancellation remains effective through the paid period. Phase 07 introduces no prices or payment processing.
- **PEND-08** covers retention and permanent purge. Deletion hides the scan and fences result writes. Existing pre-signed links expire at their original TTL. A crash between S3 and SQL can leave private orphan objects for reconciliation.
- Doctor assignment, new clinical reviews and retake messaging are deferred. TASK-03.3, TASK-04.3 and the production malware scanner remain pending.

## Files in the change

- `.env.example`
- `README.md`
- `apps/ai-service/Dockerfile`
- `apps/ai-service/app/inference.py`
- `apps/ai-service/app/main.py`
- `apps/ai-service/app/quality_gate.py`
- `apps/ai-service/app/schemas.py`
- `apps/ai-service/requirements-model.txt`
- `apps/ai-service/requirements.txt`
- `apps/ai-service/tests/test_health.py`
- `apps/ai-service/tests/test_inference.py`
- `apps/api/Dockerfile`
- `apps/api/package.json`
- `apps/api/prisma/migrations/20261212090000_scan_processing/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/config/env.validation.ts`
- `apps/api/src/common/filters/global-http-exception.filter.ts`
- `apps/api/src/common/logger/logger.module.ts`
- `apps/api/src/common/storage/storage.service.ts`
- `apps/api/src/modules/health/dto/health.dto.ts`
- `apps/api/src/modules/health/health.service.ts`
- `apps/api/src/modules/scans/inference.client.spec.ts`
- `apps/api/src/modules/scans/inference.client.ts`
- `apps/api/src/modules/scans/scan-access.ts`
- `apps/api/src/modules/scans/scan-worker.ts`
- `apps/api/src/modules/scans/scan.dto.ts`
- `apps/api/src/modules/scans/scans.controller.ts`
- `apps/api/src/modules/scans/scans.module.ts`
- `apps/api/src/modules/scans/scans.service.ts`
- `apps/api/test/scan-worker.int-spec.ts`
- `apps/api/test/scans.e2e-spec.ts`
- `docker-compose.model.yml`
- `docker-compose.yml`
- `docs/AI_INFERENCE_FLOW.md`
- `docs/AI_MEDICAL_SAFETY.md`
- `docs/AI_MODEL_INTEGRATION.md`
- `docs/AI_SCANNING_MODULE.md`
- `docs/AI_SERVICE_ARCHITECTURE.md`
- `docs/API_ENDPOINTS.md`
- `docs/DATABASE_ERD.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/ENVIRONMENT_VARIABLES.md`
- `docs/IMPLEMENTATION_TASKS.md`
- `docs/PHASE_07_REPORT.md`
- `docs/REQUIREMENTS_TRACEABILITY.md`
- `docs/SECURITY_REQUIREMENTS.md`
- `package-lock.json`

The local ignored .env points AI_MODEL_DIR at the companion release. The commit contains source, configuration templates, migration SQL, tests and documentation. Model weights, datasets, patient images and original Figma exports remain outside the commit.
