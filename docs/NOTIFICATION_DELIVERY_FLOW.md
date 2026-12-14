# Notification Delivery Flow — Naillix

## 1. End-to-End Lifecycle

1. **Domain Transaction Commits:** An upstream module (Auth, Verification, Scans, Appointments, Consultations, Chat, Payments, Subscriptions, Settlements) writes its business state and an `audit_logs` or `chat_events` record in the same ACID PostgreSQL transaction. Failed transactions roll back completely and never emit notifications.
2. **Event Consumption:** `NotificationEventConsumerService` queries unprocessed `audit_logs` and `chat_events` (`NOT EXISTS` in `processed_domain_events`), resolves intended recipients, evaluates `NotificationRoutingService` against role/status/preferences, renders localized EN/AR copy via `NotificationTemplateService`, inserts `notifications` (idempotent on `(user_id, dedup_key)`), and marks `processed_domain_events`.
3. **Queue Dispatch:** `NotificationQueueService` enqueues a BullMQ job on `notifications-dispatch` with deterministic job ID `deliver_<notificationId>` (avoiding BullMQ's forbidden `:` delimiter) and bounded exponential backoff (`NOTIFICATION_MAX_ATTEMPTS`, `NOTIFICATION_JOB_TIMEOUT_MS`).
4. **Channel Execution (`NotificationDeliveryService`):**
   - **`in_app`:** Already persisted in `notifications`; records a `sent` delivery row.
   - **`realtime`:** Emits `notification:created` and `notification:unread_count` to `user:<userId>` on `/notifications` via `NotificationsGateway` (Redis pub/sub fan-out across all API instances).
   - **`push`:** Fetches active encrypted `device_registrations` for the user (skipping chat push when `CHAT_SUPPRESS_PUSH_WHEN_ONLINE=true` and user is connected). Decrypts tokens in memory only, calls `PushNotificationProviderPort.sendMulticast()`, logs per-device `notification_deliveries` rows, and automatically deactivates tokens returning permanent FCM errors (`UNREGISTERED`, `INVALID_ARGUMENT`, `SENDER_ID_MISMATCH`).
   - **`email`:** Sends localized HTML/text email via `EmailNotificationProvider` (`MailService`) when the template defines email copy and routing permits email.
5. **Failure Handling & Recovery:** Retryable failures (`UNAVAILABLE`, `INTERNAL`, `QUOTA_EXCEEDED`, transient SMTP errors) schedule exponential backoff retries up to `NOTIFICATION_MAX_ATTEMPTS`, then transition to `dead_letter`. `NotificationReconciliationService` periodically recovers any missed events, undelivered notifications, or due retryable deliveries.
