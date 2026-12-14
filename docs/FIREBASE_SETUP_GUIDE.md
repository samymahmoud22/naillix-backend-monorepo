# Firebase Setup Guide — Naillix Backend

Step-by-step runbook to transition FCM from `PENDING_CONFIGURATION` to live push delivery in staging/production.

## 1. Create / Select Firebase Project
1. Open the [Firebase Console](https://console.firebase.google.com/) and create or select the Naillix project.
2. Register the **Android app** (download `google-services.json` for the Flutter mobile repo — never commit it to this backend repo).
3. Register the **iOS app** (download `GoogleService-Info.plist` for Flutter) and upload an **Apple Push Notification Authentication Key (`.p8` APNs Key)** under *Project Settings -> Cloud Messaging -> Apple app configuration*.

## 2. Configure Backend Credentials (Choose One)

### Option A: Service Account Environment Variables (Recommended for non-GCP hosts)
1. In Firebase Console: *Project Settings -> Service Accounts -> Generate new private key*.
2. Store the JSON securely in your secret manager (AWS Secrets Manager, GCP Secret Manager, Vault) — **never commit the JSON file to Git**.
3. Inject these environment variables into `apps/api`:
   - `FIREBASE_PROJECT_ID` = `project_id`
   - `FIREBASE_CLIENT_EMAIL` = `client_email`
   - `FIREBASE_PRIVATE_KEY` = `private_key` (with literal `\n` line breaks preserved)
   - `FIREBASE_USE_ADC=false`

### Option B: Application Default Credentials (Recommended on Cloud Run / GKE)
1. Grant the runtime GCP Service Account the `roles/firebasecloudmessaging.admin` (or `roles/firebase.sdkAdminServiceAgent`) role.
2. Set `FIREBASE_USE_ADC=true` and leave `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` blank.

## 3. Staging Verification Checklist
1. Start the API and verify logs report `FirebaseFcmPushProvider` initialized in live `fcm_http_v1` mode (no `deterministic_local` fallback warning).
2. Register a real staging device token via `POST /api/v1/notifications/devices` and confirm `GET /api/v1/notifications/devices` returns only a masked `tokenPreview`.
3. Trigger a test event (e.g., password change or test consultation status update) and verify:
   - Push arrives on physical Android and iOS devices with privacy-safe title/body and `naillix://` deep link.
   - `notification_deliveries` records `status = 'sent'` and a Firebase `provider_message_id`.
4. Uninstall/invalidate the staging token, trigger another event, and confirm the backend marks `device_registrations.is_active = false` automatically on `UNREGISTERED`.
