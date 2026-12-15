# Comprehensive Test Report — Naillix Backend (Phase 17)

## 1. Test Environment
- **Host Hardware:** Intel Core i7-7820HQ @ 2.90 GHz (8 logical cores), 31.9 GB RAM, Windows 10 Pro.
- **Runtime:** Node.js `v24.14.0`, npm `11.9.0`, Python `3.14.3` (`.venv`), Docker Desktop.
- **Isolated Local Infrastructure:** PostgreSQL 16 (`naillix_test`; `naillix_dev` preserved untouched), Redis 7 (isolated DB 1), MinIO (`naillix-test-media`), Mailpit (`localhost:1025/8025`).

## 2. Automated Suite Summary (Post-Final Edit)
- **NestJS Unit (`npm test`):** 26/26 suites, **150/150 tests PASS** (26.7s).
- **PostgreSQL / Redis / Service Integration (`npm run test:int`):** 12/12 suites, **92/92 tests PASS** (+3 new in `concurrency-and-reliability.int-spec.ts`, 103.3s).
- **NestJS E2E (`npm run test:e2e`, run twice consecutively):** 15/15 suites, **80/80 tests PASS** on both consecutive runs.
- **FastAPI Pytest (`apps/ai-service`):** **19/19 tests PASS** (1 Starlette deprecation warning, 2.28s).
- **Total Distinct Passing Automated Cases:** **341** (+3 over Phase 16's 338).

## 3. Standalone Local Verification Scripts
- **Two-Process Redis Socket.IO (`scripts/verify-notification-processes.cjs`):** PASS (`notification:read` propagated across 2 separate API processes; `bystanderLeakCount: 0`).
- **HTTP Load, Socket.IO Load, OpenAPI Export & PostgreSQL Backup/Restore (`scripts/verify-phase17-performance-and-backup.cjs`):** PASS (`664 RPS` baseline, `757.3 RPS` spike, `20/20` unauthorized Socket.IO rejected, `docs/openapi-v1.json` 143 paths / 159 operations, backup/restore parity `44|8|818|14`).
