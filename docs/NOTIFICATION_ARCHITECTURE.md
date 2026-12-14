# Notification Architecture — Naillix

## 1. Component Overview

`NotificationsModule` is a `@Global()` NestJS module (`apps/api/src/modules/notifications/`) structured around clean provider ports, durable PostgreSQL event consumption, BullMQ asynchronous workers, and shared Redis Socket.IO fan-out.

```mermaid
flowchart LR
  A["Committed Domain Tx<br/>(audit_logs / chat_events)"] --> B["NotificationEventConsumerService<br/>(NOT EXISTS processed_domain_events)"]
  B --> C["NotificationRoutingService &<br/>NotificationTemplateService"]
  C --> D["PostgreSQL notifications<br/>(unique user_id, dedup_key)"]
  D --> E["BullMQ notifications-dispatch"]
  E --> F["NotificationDeliveryService<br/>(notification_deliveries)"]
  F --> G["NotificationsGateway<br/>(/notifications + Redis Pub/Sub)"]
  F --> H["FirebaseFcmPushProvider<br/>(HTTP v1 / Deterministic Fallback)"]
  F --> I["EmailNotificationProvider<br/>(MailService / Mailpit)"]
  J["NotificationReconciliationService"] --> B
  J --> F
```

## 2. Key Architectural Decisions

- **No Duplicate Outbox Tables:** Phases 03–13 already persist durable domain events transactionally inside `audit_logs` and `chat_events`. `NotificationEventConsumerService` consumes these via a `NOT EXISTS` query against `processed_domain_events`, guaranteeing committed-transaction-only notification generation without starving behind previously processed rows.
- **Provider Abstractions (Ports):** `PushNotificationProviderPort`, `EmailNotificationProviderPort`, and `RealtimeNotificationProviderPort` decouple business routing and delivery tracking from Firebase Admin SDK, SMTP/Mailpit, and Socket.IO.
- **Shared Infrastructure:** Reuses `PrismaService`, `RedisService`, `MailService`, and `ChatIoAdapter` (`@socket.io/redis-adapter`). No duplicate Redis or Socket.IO servers are created.
- **Single Deduplicated Email Path:** `VerificationNotificationsService` triggers `NotificationQueueService.pollAndEnqueue()` rather than sending standalone emails, eliminating duplicate verification emails while preserving admin review feedback in email bodies.
- **At-Least-Once Internal Processing with Idempotent Deduplication:** Unique constraints on `processed_domain_events(event_key)`, `notifications(user_id, dedup_key)`, and `notification_deliveries(dedup_key)` prevent duplicate internal records and duplicate retries, while acknowledging that external push/SMTP networks provide at-least-once semantics rather than theoretical exactly-once delivery.
