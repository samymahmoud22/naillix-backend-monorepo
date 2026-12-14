# Firebase Cloud Messaging (FCM) Integration — Naillix

> **Current Status:** `PENDING_CONFIGURATION` for live external delivery. The official Firebase Admin SDK HTTP v1 integration is implemented and unit/integration tested; live Android/iOS delivery requires provisioning a Firebase project and credentials.

## 1. Official SDK & Protocol

- **Package:** `firebase-admin` (`firebase-admin/app`, `firebase-admin/messaging`).
- **API:** FCM HTTP v1 via `messaging.sendEachForMulticast()` (chunked to the official maximum of **500 tokens per batch**). Deprecated legacy FCM HTTP/XMPP APIs are strictly not used.
- **Official References:**
  - Firebase Admin SDK Setup: https://firebase.google.com/docs/admin/setup
  - Send Messages with FCM HTTP v1 (`sendEachForMulticast`): https://firebase.google.com/docs/cloud-messaging/send-message
  - FCM Error Codes: https://firebase.google.com/docs/cloud-messaging/send-message#admin
  - APNs Configuration for iOS: https://firebase.google.com/docs/cloud-messaging/ios/certs

## 2. Credential Modes

1. **Service Account Environment Variables:** `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` (validated together in `env.validation.ts` — partial configuration fails startup fast).
2. **Application Default Credentials (ADC):** Set `FIREBASE_USE_ADC=true` when running on Google Cloud Run / GKE / Compute Engine with workload identity.
3. **Deterministic Local Fallback:** When neither Service Account nor ADC is configured, `FirebaseFcmPushProvider` operates in deterministic local mode (`providerMode: 'deterministic_local'`), supporting predictable synthetic test tokens (e.g., `unregistered`, `invalid`, `retryable`) without making external network calls.

## 3. Error Classification & Token Hygiene

| FCM Error Code | Classification | Backend Action |
|---|---|---|
| `messaging/registration-token-not-registered` | Permanent invalid token | Deactivate `device_registrations` row (`isActive = false`, `invalidatedReason = 'fcm_unregistered'`) |
| `messaging/invalid-registration-token`, `messaging/invalid-argument` | Permanent invalid token | Deactivate `device_registrations` row |
| `messaging/mismatched-credential`, `messaging/sender-id-mismatch` | Permanent invalid token | Deactivate `device_registrations` row |
| `messaging/unavailable`, `messaging/internal-error`, `messaging/server-unavailable`, `messaging/quota-exceeded` | Retryable | Mark delivery `failed` with `nextRetryAt` and throw `RetryableNotificationDeliveryError` for BullMQ backoff |
| Other non-retryable errors | Permanent | Mark delivery `dead_letter` (no infinite retry loops) |

## 4. Platform Payloads

- **Android:** `priority: 'high'`, privacy-safe `notification: { title, body }`, structured `data` (`notificationId`, `category`, `type`, `deepLink`, `resourceType`, `resourceId`).
- **iOS (APNs):** `aps: { alert: { title, body }, sound: 'default', badge }` with `apns-priority: '10'` and privacy-safe custom data keys.
