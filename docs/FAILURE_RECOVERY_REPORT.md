# Failure Recovery Verification Report — Phase 17

| Failure Scenario | Verified Mechanism | Evidence |
|---|---|---|
| **Notification Worker / API Crash** | Committed `audit_logs` & `chat_events` recovered idempotently via `NotificationReconciliationService` (`NOT EXISTS processed_domain_events`) | `notifications.int-spec.ts` + `concurrency-and-reliability.int-spec.ts` |
| **ClamAV Scanner Unreachable / Timeout** | Fail-closed `scanner_unavailable` -> HTTP `503 Service Unavailable`; unscanned documents never stored as clean | `totp.util.spec.ts` (closed TCP port `ECONNREFUSED` test) |
| **FastAPI AI Inference Unavailable** | BullMQ `ScanWorker` marks scan `failed` (`SERVICE_UNAVAILABLE`) with atomic audit event and bounded retries; never fabricates medical predictions | `scan-worker.int-spec.ts` |
| **Payment / Payout Provider Timeout** | Ambiguous outcomes routed to reconciliation/review states; idempotency keys (`provider_txn_id`, `requestKey`, `settlementId`) prevent duplicate charges or payouts | `payments.int-spec.ts`, `settlements.int-spec.ts` |
| **Redis / Multi-Instance Socket.IO** | Eager pub/sub connect in `NotificationsGateway` + periodic DB session revalidation + REST gap recovery on reconnect | `verify-notification-processes.cjs`, `chat.e2e-spec.ts` |
| **PostgreSQL Disaster Recovery** | Verified full `pg_dump` -> `psql` restore into disposable DB with 100% table, migration, and ledger row parity | `scripts/verify-phase17-performance-and-backup.cjs` |
