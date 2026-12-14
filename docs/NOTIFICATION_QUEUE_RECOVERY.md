# Notification Queue, Retries & Crash Recovery — Naillix

## 1. BullMQ Queues & Workers

`NotificationQueueService` (`apps/api/src/modules/notifications/notification-queue.service.ts`) runs two Redis-backed BullMQ queues sharing the deployment's isolated Redis instance (`REDIS_URL` in dev/prod, `TEST_REDIS_URL` in test):

| Queue | Purpose | Job ID Format | Concurrency / Attempts |
|---|---|---|---|
| `notifications-dispatch` | Delivers persisted notifications across `in_app`, `realtime`, `push`, and `email` | `deliver_<notificationId>` | `NOTIFICATION_QUEUE_CONCURRENCY` (default `5`), `NOTIFICATION_MAX_ATTEMPTS` (default `5`), exponential backoff, `NOTIFICATION_JOB_TIMEOUT_MS` (default `30000`) |
| `notifications-reminders` | Delayed appointment reminder jobs (when enabled by product policy) | `reminder_appt_<consultationId>` | Concurrency `2`, 3 attempts with exponential backoff |

> **BullMQ Job ID Rule:** Job IDs strictly avoid the `:` character (reserved by BullMQ v5).

## 2. Crash & Restart Recovery (`NotificationReconciliationService`)

Because domain events are committed inside PostgreSQL (`audit_logs`, `chat_events`) and notifications/deliveries are persisted in PostgreSQL (`notifications`, `notification_deliveries`, `processed_domain_events`), an API or worker crash cannot silently lose notifications:

1. **Unprocessed Events Sweep:** Re-runs `NotificationEventConsumerService.processPendingEvents()` using `NOT EXISTS` against `processed_domain_events` to pick up any committed domain events created while workers were offline.
2. **Undelivered Notifications Sweep:** Finds recent `notifications` that have zero `notification_deliveries` rows and re-enqueues them on `notifications-dispatch`.
3. **Retryable Failed Deliveries Sweep:** Finds `notification_deliveries` in `status = 'failed'` whose `next_retry_at <= NOW()` and `attempts < NOTIFICATION_MAX_ATTEMPTS`, re-enqueuing delivery.
4. **Dead-Letter Isolation:** Deliveries that exceed `NOTIFICATION_MAX_ATTEMPTS` or encounter permanent provider errors transition to `status = 'dead_letter'` with `last_error_code` and `last_error_message` for operator inspection without blocking healthy deliveries.

## 3. Delivery Semantics

- **Internal Persistence:** Strictly idempotent via `processed_domain_events(event_key)` PK, `notifications(user_id, dedup_key)` unique index, and `notification_deliveries(dedup_key)` unique index.
- **External Providers (FCM / SMTP):** At-least-once delivery with bounded retries. If a network timeout occurs after an external provider accepts a message, a retry may deliver twice; clients should deduplicate using `notificationId`.
