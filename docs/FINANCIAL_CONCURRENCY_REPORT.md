# Financial Concurrency & Ledger Integrity Report — Phase 17

Verified in `apps/api/test/concurrency-and-reliability.int-spec.ts`, `payments.int-spec.ts`, `subscriptions.int-spec.ts`, and `settlements.int-spec.ts`:

- **Payment Capture Idempotency (20x Concurrent):** 20 simultaneous inserts sharing `provider_txn_id` produced **strictly 1 committed payment** and 19 unique-constraint rejections; zero duplicate captures.
- **Financial Ledger Accrual Idempotency (15x Concurrent):** 15 simultaneous `finance_entries` inserts sharing idempotency `key` produced **strictly 1 ledger entry**; zero duplicate doctor earnings.
- **Database-Level Append-Only Immutability:** Attempted `DELETE` on `finance_entries` was **rejected by PostgreSQL trigger** (`P0001: Financial journal is append only`), confirming operational/test code cannot mutate or erase historical ledger rows.
- **Settlement & Refund Concurrency:** Existing `settlements.int-spec.ts` and `payments.int-spec.ts` verified concurrent refund limits, settlement allocation uniqueness, and payout idempotency using synthetic test providers only (no real transactions or transfers).
