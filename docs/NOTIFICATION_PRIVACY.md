# Notification Privacy & Healthcare Data Protection — Naillix

Because push notifications appear on locked device screens and emails traverse third-party SMTP relays, Naillix enforces strict PHI/PII minimization across all notification channels.

## 1. Prohibited Content in Push, Email & Realtime Payloads

`NotificationTemplateService` enforces a hard `DISALLOWED_PARAM_KEYS` blocklist (`diagnosis`, `prediction`, `confidence`, `aiStatus`, `messageBody`, `clinicalNotes`, `nationalId`, `iban`, `bankAccount`, `token`, `otp`, `password`, `presignedUrl`, `videoToken`).
- **AI Nail Scans:** Push/in-app copy states only *"Your AI scan update is ready — Automated informational guidance is ready to view in Naillix. This is not a medical diagnosis."* Never includes condition names, severity, or confidence percentages.
- **Chat Messages:** Push/in-app copy states *"New message received — Open Naillix to read your private message."* Never includes message text or private image URLs.
- **Consultations:** Never includes clinical notes, impressions, or LiveKit video room tokens.
- **Doctor Verification & Settlements:** Never includes national ID numbers, license document URLs, or raw IBAN/bank account numbers. Verification rejection/change-request notes are included only in the doctor's transactional email body (never in push notifications).

## 2. Device Token Encryption & Ownership Isolation

- FCM tokens are encrypted at rest in `device_registrations.token_ciphertext` using **AES-256-GCM** (derived key) and looked up via a **SHA-256 `token_hash`**.
- Plaintext tokens are decrypted only in memory inside `NotificationDeliveryService` immediately before dispatch and are never logged or returned in HTTP responses (`tokenPreview` masks the middle characters).
- **Atomic Account Switching:** Re-registering an existing device token under a new authenticated user atomically reassigns the `device_registrations` row to the new `userId` and `sessionId`, preventing the previous user from receiving pushes on that shared device.
- **Logout Deregistration:** `AuthService.logout()` deactivates device registrations bound to that `sessionId`; `AuthService.logoutAllDevices()` deactivates all device registrations for that `userId`.

## 3. HTTP & WebSocket Access Controls

- All `/api/v1/notifications*` responses set `Cache-Control: private, no-store`.
- Every notification and device endpoint scopes queries by `userId = currentUser.id`; cross-user access is denied.
- Socket.IO `/notifications` assigns rooms server-side (`user:<userId>`) and periodically revalidates the backing JWT session in PostgreSQL, disconnecting revoked, suspended, or deleted sessions automatically.
