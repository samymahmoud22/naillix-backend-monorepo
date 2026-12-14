# Notifications Module — HTTP & Realtime API Contract

`NotificationsModule` (`apps/api/src/modules/notifications/`) provides centralized, privacy-preserving in-app, realtime Socket.IO, Firebase Cloud Messaging (FCM) push, and transactional email notifications for Patients, Doctors, and Administrators.

## Security & Privacy Guarantees

- All HTTP endpoints require a valid JWT access token (`JwtAuthGuard`) and return `Cache-Control: private, no-store`.
- Strict resource ownership: users can only list, read, mark read, or manage devices belonging to their own `userId`. Cross-user requests return `404` or `403`.
- Notification payloads never contain raw medical diagnoses, AI confidence scores, clinical notes, raw chat bodies, OTPs, passwords, IBANs, national IDs, or presigned S3 URLs.
- Raw FCM device tokens are encrypted at rest with AES-256-GCM and never returned in API responses (only masked `tokenPreview`).

## REST Endpoints (`/api/v1/notifications`)

| Method | Path | Description | Auth / Role |
|---|---|---|---|
| `GET` | `/api/v1/notifications` | Cursor-paginated notification list (`limit` 1–50, `cursor`, `category`, `unreadOnly`) | Authenticated (own) |
| `GET` | `/api/v1/notifications/unread-count` | Unread badge count (`{ unreadCount }`) | Authenticated (own) |
| `GET` | `/api/v1/notifications/:id` | Single notification detail | Authenticated (own) |
| `PATCH` | `/api/v1/notifications/:id/read` | Mark single notification read (idempotent; emits `notification:read`) | Authenticated (own) |
| `POST` | `/api/v1/notifications/read-all` | Mark all unread notifications read (idempotent; emits `notification:read`) | Authenticated (own) |
| `POST` | `/api/v1/notifications/devices` | Register or rotate an FCM device token (`token`, `platform`, optional `previousToken`, `appVersion`, `deviceLabel`, `locale`) | Authenticated (own + session) |
| `GET` | `/api/v1/notifications/devices` | List active registered devices (masked `tokenPreview` only) | Authenticated (own) |
| `DELETE` | `/api/v1/notifications/devices/:id` | Deactivate/remove an owned device registration | Authenticated (own) |

## Notification Preferences

Notification preferences reuse the Phase 04 endpoint without duplication:
- `GET /api/v1/users/me/notification-preferences`
- `PUT /api/v1/users/me/notification-preferences`

Phase 14 adds channel-level toggles (`emailEnabled`, `pushEnabled`, `inAppEnabled`) alongside existing category toggles (`appointmentReminders`, `doctorReplies`, `scanResults`, `planReminders`, `consultationRequests`, `patientMessages`, `settlementUpdates`, `adminAlerts`). `securityAndPaymentAlerts` remains immutable `true`.

## Realtime Socket.IO Namespace

Namespace: `/notifications` (shares `ChatIoAdapter` and Redis pub/sub).
- Server events: `notification:created`, `notification:read`, `notification:unread_count`.
- See [WEBSOCKET_EVENTS.md](WEBSOCKET_EVENTS.md) and [NOTIFICATION_FLUTTER_INTEGRATION.md](NOTIFICATION_FLUTTER_INTEGRATION.md).
