# Phase 18 Report — Deployment, CI/CD, Gap Closure & Final Release Readiness

**Date:** 2026-12-15  
**Scope:** Phase 18-A (Outstanding Gap Closure), Phase 18-B (Production Infrastructure & CI/CD), Phase 18-C (Final Audit, Handover & Release Validation)  
**Status:** `COMPLETED (LOCAL & STAGING-READY; EXTERNAL PRODUCTION BLOCKERS EXPLICITLY PRESERVED)`

## 1. Phase 18-A — Outstanding Gap Closure

1. **Completed `TASK-07.2` (Standalone Doctor Scan Review & Photo Retake Workflow):**
   - Added `ScanReviewsService` (`apps/api/src/modules/scans/scan-reviews.service.ts`) and `DoctorScanReviewsController` (`apps/api/src/modules/scans/doctor-scan-reviews.controller.ts`), plus `GET /api/v1/scans/:id/reviews` on `ScansController`.
   - Enforced doctor role, verified doctor status, active `Naillix Pro` entitlement (`EntitlementService`), explicit clinical scope (`ScanAccess.scope` via verified paid consultation or prior review), completed-scan state gate (`409` on draft/processing), documented Figma retake reason tags (`Too blurry`, `Poor lighting`, `Wrong angle`, `Nail not fully visible`, `Too far away`), strict immutability of original AI inference fields (`aiStatus`, `aiConfidence`, `aiFindings`, `aiRawResponse`), and audit logging (`scan.reviewed`, `scan.retake_requested`).
   - Added 2 privacy-preserving bilingual notification templates (`scan.reviewed`, `scan.retake_requested`; total now **49 templates**) wired into `NotificationEventConsumerService`.
   - Added 5 unit tests (`scan-reviews.service.spec.ts`) and 3 E2E tests (`scan-reviews.e2e-spec.ts`), all passing.
2. **Resolved Windows Node.js v24 Code Coverage Limitation:**
   - Configured `"coverageProvider": "v8"` in `apps/api/package.json`.
   - Executed full unit coverage across all 27 unit suites (`155/155` passed, zero crashes): Statements `17.89%` (4,895/27,349), Branches `68.99%` (612/887), Functions `39.18%` (163/416), Lines `17.89%` (4,895/27,349).
3. **AI Model Verification (`border95-70c1decfd5ae`):**
   - Verified 8/8 SHA-256 artifact checksums against `D:/project gradution/smart-nail/ai-model`.
   - Fixed `docker-compose.model.yml` to explicitly pass `AI_MODEL_DIR: /models` into `naillix-ai-service`.
4. **Honest Local Infrastructure Boundary (Docker Hub TLS Interception):**
   - Pulling uncached images (`python:3.12-slim` for `requirements-model.txt` rebuild, `clamav/clamav:1.4`, `semgrep/semgrep`, `aquasec/trivy`, `zricethezav/gitleaks`) from `auth.docker.io` failed on this local Windows workstation with `x509: certificate signed by unknown authority`.
   - Accordingly, real `clamav/clamav:1.4` engine execution, containerized `requirements-model.txt` rebuild, and CI SAST/secret/container scanners are fully wired in `docker-compose.prod.yml` and `.github/workflows/security.yml` and honestly classified as `PENDING_INFRASTRUCTURE_VERIFICATION` / `PENDING_CI_EXECUTION`.

## 2. Phase 18-B — Production Infrastructure & CI/CD

- Created `.dockerignore`, `.env.production.example` (zero real secrets), `docker-compose.prod.yml` (validated with `docker compose -f docker-compose.prod.yml config -q` -> exit `0`), `infra/nginx/nginx.conf`, `infra/postgres/init-roles.sql`, `scripts/backup-postgres.sh`, `scripts/restore-postgres.sh`.
- Created GitHub Actions workflows: `.github/workflows/ci.yml`, `.github/workflows/security.yml`, `.github/workflows/cd.yml` (manual approval gate for production; NOT executed on GitHub).

## 3. Phase 18-C — Handover & Final Regression

- Regenerated live `docs/openapi-v1.json` (**146 paths / 162 operations**) and generated `docs/postman/naillix-api.postman_collection.json` (29 folders) + `docs/postman/naillix-dev.postman_environment.json` via `scripts/export-openapi-and-postman.cjs`.
- **Final Regression Results:** `349/349` distinct passing automated tests (`155` unit + `92` integration + `83` E2E [passed twice consecutively: 112.8s & 99.1s] + `19` FastAPI), 2-process Redis Socket.IO verified (`bystanderLeakCount: 0`), `0` production `npm audit` vulnerabilities, `14/14` Prisma migrations up to date.
