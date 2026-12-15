# Performance Test Plan — Naillix Backend (Phase 17)

## 1. Objectives & Guardrails
- Measure actual local HTTP throughput/latency, Socket.IO handshake capacity, booking/financial concurrency invariants, PostgreSQL `EXPLAIN ANALYZE` query plans, and backup/restore times exclusively against isolated test infrastructure (`naillix_test`, Redis DB 1).
- Never seed or stress `naillix_dev`.
- Tooling note: `k6` and `artillery` were not installed on the Windows host; reproducible Node.js harness `scripts/verify-phase17-performance-and-backup.cjs` and Jest integration suite `apps/api/test/concurrency-and-reliability.int-spec.ts` were executed instead.

## 2. Executed Scenarios
1. **HTTP Baseline Read Load:** 10 concurrent workers, 200 requests (`/api/v1/health/live`, `/api/v1/plans`).
2. **HTTP Spike Read Load:** 30 concurrent workers, 300 requests.
3. **Booking Concurrency Stress:** 10, 25, and 50 concurrent competing slot inserts against PostgreSQL partial unique & GiST exclusion constraints.
4. **Financial Concurrency Stress:** 20x concurrent duplicate payment captures + 15x concurrent duplicate ledger entries.
5. **Notification Event Consumer Backlog:** 60+ committed `audit_logs` drained in a single consumer pass.
6. **Database `EXPLAIN ANALYZE`:** Doctor directory, notification unread count, audit log cursor pagination, and `NOT EXISTS` event consumer.
7. **Socket.IO Unauthorized Handshake Load:** 20 concurrent invalid JWT connections on `/notifications`.
8. **Backup & Restore Timing:** Full `pg_dump` of `naillix_test` restored into disposable `naillix_restore_verify`.
