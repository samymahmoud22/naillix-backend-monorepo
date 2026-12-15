# Database Performance & EXPLAIN ANALYZE Report — Phase 17

Measured on local Docker PostgreSQL 16 (`naillix_test`, 44 tables, 14 applied migrations) via `apps/api/test/concurrency-and-reliability.int-spec.ts`:

| Query | Execution Time | Top Plan Node | Notes |
|---|---:|---|---|
| Doctor Directory (`verified`, sorted by `rating_avg DESC`, `LIMIT 20`) | **0.152 ms** | `Limit` | Uses verification/rating index |
| Notification Unread Count (`user_id`, `is_read = false`) | **0.203 ms** | `Aggregate` | Uses composite `(user_id, is_read, created_at DESC)` index |
| Audit Log Cursor Pagination (`ORDER BY created_at DESC, id DESC LIMIT 25`) | **2.943 ms** | `Limit` | Bounded cursor pagination; no `OFFSET` degradation |
| Notification Event Consumer (`NOT EXISTS processed_domain_events`, 24h window, `LIMIT 100`) | **0.954 ms** | `Limit` | Prevents starvation behind already-processed rows |

- **Notification Consumer Backlog Drain:** 61 committed domain events drained in **1,792.41 ms** with zero duplicate notifications (`processed_domain_events` PK + unique `(user_id, dedup_key)`).
- **Admin Aggregates (`admin.int-spec.ts`):** Operational dashboard **65.50 ms**, patient list **16.82 ms**, financial dashboard **19.51 ms**, audit log page **7.68 ms**.
