# Testing Strategy — Naillix Backend

**Frameworks:** Jest + Supertest (`apps/api`) · Pytest (`apps/ai-service`) · Dockerized PostgreSQL & Redis for integration tests.

---

## 1. Strict Privacy Rule for Test Data
- **NEVER use real patient photos, real emails, real phone numbers, or real medical histories in tests or seed files.**
- All fixtures must use synthetic identifiers (`patient_test_01@naillix.test`, synthetic dummy JPEG buffers generated in memory, fake placeholder IBANs/cards).

---

## 2. Testing Pyramid

### 2.1 Unit Tests (`*.spec.ts` / `test_*.py`)
- **Target:** Pure services, guards, DTO validators, date/timezone slot math, HMAC signature verifier, settlement aggregation math, 2-hour cancellation eligibility, password-history reuse check.
- **Mocking:** Mock Prisma, Redis, S3, and Paymob HTTP clients.
- **Coverage Goal:** >= 80% on business logic services and guards.

### 2.2 Integration Tests (`*.int-spec.ts`)
- **Environment:** Ephemeral PostgreSQL 16 + Redis 7 via Docker Compose / Testcontainers.
- **Critical Scenarios Tested:**
  1. **Concurrent Appointment Booking:** Fire 2 parallel `POST /consultations` or `POST /consultations/:id/reschedule` requests for the same doctor & slot -> verify exactly one succeeds (`201`/`200`) and the other returns `409 Conflict`.
  2. **Refresh Token Rotation & Reuse Detection:** Present an already-rotated refresh token -> verify entire token family is revoked (`401`).
  3. **Paymob Webhook Idempotency:** Send identical HMAC-verified webhook payload twice -> verify subscription/consultation activates once and no duplicate `invoices` row is created.
  4. **Account Deletion Integrity:** Call `DELETE /users/me` with valid password -> verify user PII anonymized, tokens revoked, login blocked, and historical `payments`/`consultations` rows remain intact.

### 2.3 End-to-End (E2E) Tests (`test/*.e2e-spec.ts` with Supertest)
- Full HTTP + Socket.IO lifecycle against test DB:
  - Patient Onboarding -> AI Scan Upload (mocked FastAPI response) -> Doctor Verification -> Book Video/Clinic Consultation -> Paymob Webhook -> Reschedule -> Video Token -> Doctor Notes -> Rating.
  - RBAC enforcement matrix (Patient calling `/admin/*` -> `403`; Unverified/Unsubscribed Doctor calling `/doctors/me/scans/pending` -> `403`).

---

## 3. CI Quality Gates (GitHub Actions)
Every PR runs: `eslint`, `tsc --noEmit`, `jest` unit tests, `prisma migrate deploy` + integration/E2E suite against Postgres/Redis service containers, and `pytest` on `apps/ai-service`.

## Phase 17 additions
- **Concurrency & Ledger Invariants:** `apps/api/test/concurrency-and-reliability.int-spec.ts` exercises 10/25/50-client booking slot races, 20x concurrent payment captures, 15x concurrent ledger entries, append-only `finance_entries` trigger enforcement, notification event backlog draining, and PostgreSQL `EXPLAIN ANALYZE` query plans.
- **Load, OpenAPI & Backup/Restore Verification:** `scripts/verify-phase17-performance-and-backup.cjs` validates HTTP baseline/spike read workloads, concurrent Socket.IO unauthorized rejection, OpenAPI artifact export (`docs/openapi-v1.json`), and isolated PostgreSQL `pg_dump` -> `psql` restore parity without touching `naillix_dev`. See [PHASE_17_REPORT.md](PHASE_17_REPORT.md).
