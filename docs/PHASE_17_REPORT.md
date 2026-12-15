# Phase 17 Report — Comprehensive Testing, Performance, Reliability & Release Validation

**Completion Status:** Core local validation, concurrency stress testing, HTTP/Socket.IO load testing, database `EXPLAIN ANALYZE` profiling, OpenAPI contract export, and PostgreSQL backup/restore parity completed and verified (`TASK-17.1`). Unavailable host scanners (`k6`, `artillery`, `semgrep`, `gitleaks`, `trivy`, `zap-cli`, `pip-audit`), Node v24 Windows native-addon Jest coverage, 15–30 minute soak testing, `TASK-07.2`, and external/clinical/business release blockers are reported honestly without fabrication.

---

## 1. Test Environment & Hardware
- **Host:** Intel Core i7-7820HQ @ 2.90 GHz (8 logical cores), 31.9 GB RAM, Windows 10 Pro.
- **Runtime:** Node.js `v24.14.0`, npm `11.9.0`, Python `3.14.3` (`.venv`), Docker Desktop.
- **Infrastructure:** Isolated `naillix_test` PostgreSQL 16 (14 applied migrations; `naillix_dev` preserved untouched), Redis 7 (DB 1), MinIO (`naillix-test-media`), Mailpit (`localhost:1025/8025`).

---

## 2. Exact Automated Test Counts (All Run After Final Code Edit)

| Suite / Gate | Phase 16 | Phase 17 | New | Result |
|---|---:|---:|---:|---|
| NestJS Unit Tests (`npm test`) | 150 | **150** | 0 | PASS (26/26 suites, 26.7s) |
| PostgreSQL / Redis Integration (`npm run test:int`) | 89 | **92** | +3 | PASS (12/12 suites, 103.3s) |
| NestJS E2E Run 1 (`npm run test:e2e`, consecutive) | 80 | **80** | 0 | PASS (15/15 suites, 98.2s) |
| NestJS E2E Run 2 (`npm run test:e2e`, consecutive) | 80 | **80** | 0 | PASS (15/15 suites, 96.8s) |
| FastAPI Pytest (`apps/ai-service`) | 19 | **19** | 0 | PASS (19 passed, 1 Starlette warning, 2.28s) |
| **Distinct Passing Automated Tests** | **338** | **341** | **+3** | **ALL PASS** |

- **Additional Code Hardening Verified in Phase 17:** `env.validation.ts` now rejects `ADMIN_MFA_REQUIRED=false` when `NODE_ENV=production` (verified in `totp.util.spec.ts` and `env.validation.spec.ts`).
- **Code Coverage Note:** `npm run test:cov` on Windows Node `v24.14.0` hit a native V8/Jest coverage access violation (`3221225477`) across native C++ addons (`sharp`/`argon2`); full coverage instrumentation is deferred to Linux Node 22 LTS in Phase 18 CI (no fabricated percentages).

---

## 3. Measured Performance, Concurrency & Reliability Results

- **HTTP Read Load (`scripts/verify-phase17-performance-and-backup.cjs`):**
  - Baseline (10 concurrent, 200 reqs): **664.0 RPS**, 0 errors, p50 **14.20 ms**, p95 **24.26 ms**, p99 **79.71 ms**, max **96.86 ms**.
  - Spike (30 concurrent, 300 reqs): **757.3 RPS**, 0 errors, p50 **36.79 ms**, p95 **86.45 ms**, p99 **101.50 ms**, max **102.38 ms**.
- **Booking Concurrency (`apps/api/test/concurrency-and-reliability.int-spec.ts`):**
  - 10 concurrent: **1 winner, 9 conflicts** (253.47 ms).
  - 25 concurrent: **1 winner, 24 conflicts** (34.24 ms).
  - 50 concurrent: **1 winner, 49 conflicts** (57.36 ms); zero overlapping active slots.
- **Financial Concurrency & Ledger Immutability:**
  - 20x concurrent duplicate `provider_txn_id` captures -> strictly **1 winner**.
  - 15x concurrent duplicate `finance_entries` accruals -> strictly **1 winner**.
  - PostgreSQL append-only trigger verified live (`DELETE` rejected with `Financial journal is append only`).
- **Database `EXPLAIN ANALYZE` & Notification Backlog:**
  - Doctor directory: **0.152 ms**; notification unread count: **0.203 ms**; audit cursor page: **2.943 ms**; notification consumer `NOT EXISTS`: **0.954 ms**; 61-event backlog drained in **1,792.41 ms**.
- **WebSockets:** Two-process Redis pub/sub (`scripts/verify-notification-processes.cjs`) PASS (`bystanderLeakCount: 0`); 20 concurrent unauthorized `/notifications` handshakes -> **20/20 rejected** in **43.2 ms**.
- **PostgreSQL Backup & Restore Parity (`naillix_test` -> disposable `naillix_restore_verify`):**
  - `pg_dump` (**1.33 MiB**): **1,206.1 ms**; `psql` restore (`ON_ERROR_STOP=1`): **6,784.9 ms**; exact parity verified (**44 tables**, **8 admin roles**, **818 immutable `finance_entries`**, **14 migrations**). `naillix_dev` untouched.
- **OpenAPI Contract Artifact:** Exported live to `docs/openapi-v1.json` (**143 Swagger paths**, **159 API operations**).

---

## 4. Security, Dependency, `TASK-07.2` & Blocker Status

- **Dependency Audit:** `npm audit --omit=dev`: **0 vulnerabilities**; full `npm audit`: **21 moderate** dev-only (0 high, 0 critical).
- **Local Scanners Unavailable (Not Fabricated):** `semgrep`, `gitleaks`, `trivy`, `zap-cli`, `pip-audit`, `k6`, `artillery` were not installed on the local Windows host and are scheduled for Phase 18 CI/staging.
- **`TASK-07.2` (Standalone Doctor Scan Review & Retake):** Explicitly preserved as `PENDING_IMPLEMENTATION` (not silently removed or falsely marked done).
- **Release Readiness & Blockers:** See [RELEASE_VALIDATION_MATRIX.md](RELEASE_VALIDATION_MATRIX.md) and [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md).
