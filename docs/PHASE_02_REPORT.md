# Phase 02 Implementation Report — Database & Prisma

**Tasks Completed:** `TASK-02.1`, `TASK-02.2`  
**Phase Status:** `DONE` (Validated against live PostgreSQL 16 via Docker Compose — Stopped before Phase 03)

---

## 1. Infrastructure & Connectivity Verification

- **Docker Engine:** `v29.10.1` (`build c48360f`)
- **Docker Compose:** `v5.8.1`
- **PostgreSQL Container (`naillix-postgres`):** `PostgreSQL 16.16 on x86_64-pc-linux-musl` (`healthy`, server timezone `UTC`).

---

## 2. Created & Updated Files

### Prisma Schema, Migrations & Synthetic Seed (`apps/api/prisma/`)
- `apps/api/prisma/schema.prisma` — Complete relational schema implementing **27 domain tables** and **21 PostgreSQL native enums** with UTC `@db.Timestamptz(6)` timestamps, composite indexes, and `ON DELETE CASCADE` vs `ON DELETE RESTRICT` referential rules.
- `apps/api/prisma/migrations/20261207174222_initial_schema/migration.sql` — Initial schema DDL generated and applied to PostgreSQL 16.
- `apps/api/prisma/migrations/20261207174231_constraints_and_partial_indexes/migration.sql` — Custom SQL migration adding:
  - Partial unique index `uq_doctor_active_slot` on `consultations (doctor_id, scheduled_at) WHERE status IN ('pending_payment', 'pending', 'scheduled')`.
  - Partial unique index `uq_user_default_payment_method` on `payment_methods (user_id) WHERE is_default = true`.
  - 15+ domain `CHECK` constraints (ratings `1..5`, session duration `15|30|45`, file size `<= 10 MB`, AI confidence `0..100`, non-negative fees/payments/refunds, availability day/time bounds, distinct consultation/conversation participants).
- `apps/api/prisma/migrations/migration_lock.toml`
- `apps/api/prisma/seed.ts` — Idempotent `upsert`-based synthetic seed script (`@naillix.test` synthetic fixtures only, `passwordHash: null`, tokenized placeholder card ref, and configurable `plans` marked `isPriceConfirmed: false` per `PEND-02`).

### NestJS Prisma Module, Error Mapping & Database Health Checks (`apps/api/src/`)
- `apps/api/src/common/prisma/prisma.service.ts` — Reusable `PrismaService` with lifecycle connection hooks, `checkHealth()` (`SELECT 1` + latency timing), `executeInTransaction()` (configurable isolation level + automatic `P2034` serialization conflict retry), `softDeleteNailScan()`, and static Prisma error classifiers.
- `apps/api/src/common/prisma/prisma.module.ts` — Global `PrismaModule`.
- `apps/api/src/common/filters/global-http-exception.filter.ts` — Extended to map Prisma `P2002` -> `409 RESOURCE_CONFLICT`, `P2003` -> `409 FOREIGN_KEY_CONFLICT`, and `P2025` -> `404 RESOURCE_NOT_FOUND` without leaking SQL details.
- `apps/api/src/common/logger/logger.module.ts` — Disabled `pino-pretty` worker-thread transport inside Jest (`JEST_WORKER_ID`) to prevent Node 24 worker-thread + Prisma N-API teardown collisions on Windows.
- `apps/api/src/modules/health/{health.service.ts,health.controller.ts,dto/health.dto.ts}` — Wired live PostgreSQL health probe (`checks.database: 'up'` + `databaseLatencyMs` in verbose mode; returns `503 Service Unavailable` if DB is unreachable).
- `apps/api/src/app.module.ts`, `apps/api/package.json`, `apps/api/tsconfig.json`, `package.json`

### Automated Test Suites & Documentation
- `apps/api/src/common/prisma/prisma.service.spec.ts` — Unit tests for `PrismaService` health fallback, error classifiers, and `P2034` transaction retry logic.
- `apps/api/src/common/filters/global-http-exception.filter.spec.ts` — Extended with Prisma `P2002` / `P2025` error mapping tests.
- `apps/api/src/modules/health/health.controller.spec.ts` — Extended with DB `up` latency and `503` DB `down` tests.
- `apps/api/test/jest-int.json` & `apps/api/test/database.int-spec.ts` — Live PostgreSQL 16 integration test suite (schema introspection, idempotent seed, FK `CASCADE`/`RESTRICT`, unique & `CHECK` constraints, ACID transactions, 5-way concurrent double-booking + cancellation slot release + 2-way concurrent reschedule collision, UTC normalization, soft deletion).
- `apps/api/test/app.e2e-spec.ts` — Supertest E2E suite verifying live PostgreSQL health via `GET /api/v1/health/ready?verbose=true`.
- `docs/DATABASE_ERD.md` — Mermaid ERD, partial unique index documentation, `CHECK` constraints, and FK preservation rules.

---

## 3. Installed Dependencies
- `@prisma/client` (`^6.5.0` — resolved `6.19.3`)
- `prisma` (`^6.5.0` — devDependency, resolved `6.19.3`)

---

## 4. Validation & Test Results

| Validation Gate | Command | Result |
| :--- | :--- | :--- |
| **Prisma Schema Validation** | `npm run prisma:validate` | **PASS** (`schema.prisma` valid) |
| **Prisma Client Generation** | `npm run prisma:generate` | **PASS** (Prisma Client v6.19.3 generated) |
| **Database Migrations** | `npm run prisma:migrate:deploy` | **PASS** (2 migrations applied cleanly to PostgreSQL 16) |
| **Idempotent Seed Validation** | `npm run prisma:seed` (executed twice) | **PASS** (5 configurable plans + 4 synthetic `@naillix.test` users, 0 duplicates) |
| **ESLint + Prettier** | `npm run lint` | **PASS** (0 errors, 0 warnings across `src`, `test`, `prisma`) |
| **TypeScript Strict Check** | `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 errors) |
| **Production Build** | `npm run build` | **PASS** |
| **Unit Tests (incl. Phase 01 regression)** | `npm test` | **PASS** (4 suites, **15/15 tests passed**) |
| **PostgreSQL Integration Tests** | `npm run test:int` | **PASS** (1 suite, **7/7 tests passed** against live PostgreSQL 16) |
| **Supertest E2E Tests** | `npm run test:e2e` | **PASS** (1 suite, **5/5 tests passed** with `checks.database: "up"`) |
| **FastAPI Pytest Regression** | `pytest` (`apps/ai-service`) | **PASS** (**1/1 test passed**) |

**Total Automated Tests Passing:** **28 / 28** (`15` unit + `7` DB integration + `5` E2E + `1` FastAPI).

---

## 5. Pending Business Decisions Preserved (`[PENDING]`)
- **Configurable Plan Pricing (`PEND-01`, `PEND-02`):** Stored in `plans` table with `is_price_confirmed = false`; zero hardcoded pricing in service logic.
- **Retention Window (`PEND-08`):** Soft-deletion columns (`users.deleted_at`, `nail_scans.deleted_at`) and `ON DELETE RESTRICT` ledger protections are implemented without inventing unconfirmed auto-purge deletion schedules.

---

## 6. Completion Status
- **TASK-02.1:** `DONE`
- **TASK-02.2:** `DONE`
- **Phase 02 Overall:** **COMPLETED & VALIDATED**
