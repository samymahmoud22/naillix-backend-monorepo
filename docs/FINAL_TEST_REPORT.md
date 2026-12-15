# Naillix Backend — Final Test Report

## 1. Final Executed Test Matrix (Post-Phase 18 Changes)

| Suite | Command | Suites | Tests | Result | Duration |
| :--- | :--- | :---: | :---: | :---: | :---: |
| NestJS Unit | `npm test` | 27 | 155 | **PASS** | 21.2s |
| NestJS Unit Coverage (V8) | `jest --coverage --coverageProvider=v8` | 27 | 155 | **PASS** | 93.2s |
| NestJS Integration | `npm run test:int` | 12 | 92 | **PASS** | 67.8s |
| NestJS E2E (Run 1) | `npm run test:e2e` | 16 | 83 | **PASS** | 112.8s |
| NestJS E2E (Run 2 — Consecutive) | `npm run test:e2e` | 16 | 83 | **PASS** | 99.1s |
| FastAPI AI Service | `pytest apps/ai-service/tests` | 2 | 19 | **PASS** | 1.02s |
| Multi-Instance Redis Socket.IO | `scripts/verify-notification-processes.cjs` | 1 | 1 | **PASS** | < 5s |
| **Total Distinct Automated Tests** | — | **57** | **349** | **100% PASS** | — |

## 2. Measured Unit Code Coverage (`coverageProvider: "v8"`)

- **Statements:** `17.89%` (`4,895 / 27,349`)
- **Branches:** `68.99%` (`612 / 887`)
- **Functions:** `39.18%` (`163 / 416`)
- **Lines:** `17.89%` (`4,895 / 27,349`)

*Note: Unit coverage reflects pure unit specs only; NestJS controllers, Prisma repositories, guards, workers, and gateways are primarily verified by the 92 integration and 83 E2E tests against live PostgreSQL, Redis, MinIO, and Mailpit.*

## 3. Concurrency, Database & Backup Verification

- **Booking Concurrency:** 10 / 25 / 50 simultaneous slot requests -> strictly **1 winner**, zero double-bookings (`127.9ms` / `31.8ms` / `58.6ms`).
- **Query Plans (`EXPLAIN ANALYZE`):** Doctor directory `0.073 ms`, unread count `0.079 ms`, audit cursor page `1.396 ms`, outbox `NOT EXISTS` `0.505 ms`.
- **PostgreSQL Backup/Restore (Phase 17):** Custom dump `1.21s`, restore `6.78s`, exact `44|8|818|14` parity.
- **Sustained Multi-Hour Soak Test:** Not executed on local workstation (`PENDING_STAGING_EXECUTION`).
