# Flutter Client Integration Guide — Notifications & FCM

## 1. Device Token Lifecycle (`firebase_messaging`)

1. **After Login / Session Restore:** Request OS notification permission (`FirebaseMessaging.instance.requestPermission()`), obtain the FCM token (`getToken()`), and call:
   ```http
   POST /api/v1/notifications/devices
   Authorization: Bearer <accessToken>
   Content-Type: application/json

   {
     "token": "<fcmToken>",
     "platform": "android",
     "appVersion": "1.0.0",
     "deviceLabel": "Pixel 8",
     "locale": "en"
   }
   ```
2. **Token Rotation (`onTokenRefresh`):** Subscribe to `FirebaseMessaging.instance.onTokenRefresh`. Whenever Firebase rotates the token, call `POST /api/v1/notifications/devices` with both `"token": newToken` and `"previousToken": oldToken`. The backend atomically deactivates the old token and activates the new one.
3. **Logout:** Calling `POST /api/v1/auth/logout` or `POST /api/v1/auth/logout-all` automatically deactivates session-bound device tokens on the server. Also delete the local cached token reference on the client.
4. **Account Switching:** Simply register the device token after signing into the new account; the backend atomically reassigns ownership to the new user so the previous user stops receiving pushes on that device.

## 2. Realtime Updates (`/notifications` Socket.IO)

Connect with `socket_io_client`:
- URL: `<API_ORIGIN>/notifications`
- Transports: `['websocket']`
- Auth payload: `{ 'token': accessToken }`
- Listen for:
  - `notification:created` -> prepend to notification list (deduplicate by `id`) and update unread badge from `unreadCount`.
  - `notification:read` -> mark matching `notificationId` (or all if `null`) as read and update `unreadCount`.
  - `notification:unread_count` -> sync badge count.
- On reconnect or app resume from background, refresh `GET /api/v1/notifications` and `GET /api/v1/notifications/unread-count`.

## 3. Deep Link Routing (`naillix://`)

Both push `data.deepLink` and in-app notification `deepLink` fields use consistent routes:
- `naillix://scans/<scanId>` -> Scan Result screen (fetch fresh data over authenticated REST; never rely on push text for medical details)
- `naillix://appointments/<consultationId>` / `naillix://consultations/<consultationId>` -> Appointment / Consultation Detail
- `naillix://conversations/<conversationId>` -> Chat Room
- `naillix://payments/<paymentId>` / `naillix://billing/invoices/<invoiceId>` -> Payment / Invoice Detail
- `naillix://subscription` -> Subscription Management
- `naillix://verification` -> Doctor Verification Status
- `naillix://doctor/earnings` / `naillix://doctor/settlements/<id>` -> Doctor Earnings & Settlements
- `naillix://security` -> Security Settings
