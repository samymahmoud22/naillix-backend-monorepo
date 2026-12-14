# External Services — Naillix Backend

All external services required to fulfill the features identified across the 5 Figma pages:

---

## 1. Paymob (Payment Gateway — Egypt)
- **Purpose:** Primary payment processor explicitly named in Figma (`Secure checkout powered by Paymob`) for subscriptions (`Naillix Plus`, `Naillix Pro`), consultations (Video/Chat/Clinic), one-time AI reports (149 EGP), saved card tokenization, and admin refunds across Bank Cards (Visa, Mastercard, Meeza), Mobile Wallets (Vodafone Cash, Orange Cash, Etisalat Cash, WE Pay), and Kiosk/BNPL (`Aman`, `Masary`, `valU`).
- **Free or Paid:** Paid per transaction (percentage + fixed fee per payment method; sandbox/test mode is free).
- **Required Credentials:**
  - `PAYMOB_API_KEY`
  - `PAYMOB_SECRET_KEY` / `PAYMOB_PUBLIC_KEY` (for Intention/Unified Checkout API)
  - `PAYMOB_HMAC_SECRET` (mandatory for webhook verification)
  - `PAYMOB_INTEGRATION_ID_CARD`, `PAYMOB_INTEGRATION_ID_WALLET`, `PAYMOB_INTEGRATION_ID_KIOSK` / `VALU`
- **Integration Requirements:** Server-side Intention/Order creation, client redirect/iframe or wallet push notification, HMAC-SHA512 verified webhook (`POST /payments/paymob/webhook`), idempotent transaction deduplication, and Refund API integration.
- **Possible Alternatives:** Fawry Pay, Stripe (does not natively support Meeza / Egyptian mobile wallets), Kashier, PayTabs Egypt.

## 2. Telehealth Video SDK

Self-hosted LiveKit is verified for local development. Production selection is tracked under PEND-04. The [provider evaluation and reproducible media test](VIDEO_PROVIDER_INTEGRATION.md) covers SDK compatibility, license, deployment, cost considerations and clinical privacy review.
- **Purpose:** Powers a private room for the booked video duration (`Start call`, `Waiting room`, `Connected · 12:48`, `Connection lost`).
- **Free or Paid:** Freemium + Paid usage-based (LiveKit Cloud offers free monthly participant minutes; self-hosted LiveKit is free open-source aside from server/TURN bandwidth; Agora offers 10,000 free minutes/month).
- **Required Credentials:**
  - LiveKit: `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_API_URL`, `LIVEKIT_WS_URL`
  - (Or Agora: `AGORA_APP_ID`, `AGORA_APP_CERTIFICATE`)
- **Integration Requirements:** Backend generates short-lived room tokens (`POST /consultations/:id/video-token`) restricted to the consultation's patient & doctor starting 5 minutes before `scheduled_at`; webhook for participant disconnect/call-end events.
- **Possible Alternatives:** Agora, Twilio Video, Daily.co, 100ms, or self-hosted LiveKit + Coturn.

## 3. Private Object Storage (AWS S3 / Cloudflare R2)
- **Purpose:** Encrypted private storage for nail scan photos, doctor verification documents (`Medical license.pdf`, `National ID.jpg`, `Specialty certificate.pdf`), chat photo attachments, avatars, and generated invoice/report PDFs.
- **Free or Paid:** Paid usage-based with free tiers (Cloudflare R2 has a generous 10 GB/month free tier with zero egress fees; AWS S3 has a 12-month limited free tier).
- **Required Credentials:** `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`.
- **Integration Requirements:** Block all public ACLs; generate short-lived pre-signed PUT/GET URLs; enable AES-256 SSE encryption at rest.
- **Possible Alternatives:** AWS S3, Cloudflare R2, Google Cloud Storage, MinIO (self-hosted).

## 4. Transactional Email Service (Resend / Postmark / SendGrid / AWS SES)
- **Purpose:** Sends 6-digit Email OTP verification codes, password reset codes, doctor invite links, verification decision emails (`Approve`/`Reject`/`Request changes`), booking confirmations, and receipts.
- **Free or Paid:** Freemium (Resend: 3,000 emails/month free; SendGrid/Brevo free tiers; AWS SES ~$0.10 per 1,000 emails).
- **Required Credentials:** `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM_ADDRESS`.
- **Integration Requirements:** Bilingual EN/AR (RTL) HTML email templates, async dispatch via BullMQ with retry backoff.
- **Possible Alternatives:** Resend, AWS SES, Postmark, Mailgun, Brevo.

## 5. Push Notifications (Firebase Cloud Messaging — FCM)
- **Purpose:** Real-time mobile/web push notifications (`Appointment starts soon`, `Dr. Jane reviewed your scan`, `New message`, `Consultation accepted/declined`, `Request new photo`).
- **Free or Paid:** Free (Firebase Cloud Messaging is free at all tiers).
- **Required Credentials:** `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (Service Account JSON).
- **Integration Requirements:** Device token registration endpoint (`POST /users/me/devices` — store FCM tokens), preference filtering before dispatch.
- **Possible Alternatives:** OneSignal (freemium), Expo Push Service (if mobile app uses Expo), Apple APNs direct + FCM.

## 6. OAuth Identity Providers (Google & Apple)
- **Purpose:** Social login buttons shown on Sign In (`Continue with Google`, `Continue with Apple`).
- **Free or Paid:** Google OAuth is free; Sign in with Apple requires an Apple Developer Program membership ($99/year).
- **Required Credentials:**
  - Google: `GOOGLE_CLIENT_ID` (Web/iOS/Android), `GOOGLE_CLIENT_SECRET`
  - Apple: `APPLE_SERVICE_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`
- **Integration Requirements:** Server-side ID token signature & audience (`aud`) verification via Google/Apple public JWKS.
- **Possible Alternatives:** Managed auth platforms like Auth0, Clerk, or Supabase Auth (though custom JWT + JWKS verification avoids vendor lock-in).

## 7. Doctor Payout / Bank Transfer Rail (For Tuesday Settlements)
- **Purpose:** Automates or executes weekly Tuesday bank transfers to verified doctors (`Settlements` in Admin Portal, with automatic next-day retry on failure).
- **Free or Paid:** Paid (bank/payout API transaction fees apply).
- **Required Credentials:** Depends on chosen Egyptian payout rail (e.g., Paymob Payouts API credentials or corporate bank API credentials).
- **Integration Requirements:** Weekly cron job (Tuesday morning), batch settlement generation, status reconciliation, automatic Wednesday retry for failed transfers.
- **Possible Alternatives:** Paymob Payouts API, corporate bank bulk-transfer export + manual reconciliation by Admin until automated rail is contracted.

## 8. Internal / Self-Hosted AI Nail Analysis Service
- **Purpose:** Runs image quality checks (blur, lighting, framing) and nail health inference (`Healthy`, `Monitor`, `See a doctor`, confidence %, condition matches).
- **Free or Paid:** Self-hosted compute/GPU cost (e.g., cloud GPU VM or serverless inference like Modal/RunPod/AWS SageMaker).
- **Required Credentials:** `AI_SERVICE_URL`, `AI_SERVICE_API_KEY`.
- **Integration Requirements:** Internal HTTP/gRPC endpoint accepting image keys/streams and returning structured JSON within ~10s timeout.
- **Possible Alternatives:** Self-hosted FastAPI + PyTorch/ONNX on GPU VM, Hugging Face Inference Endpoints, AWS SageMaker.

## Paymob implementation status

The server implements intention creation, hosted checkout, signed transaction callbacks, authenticated inquiry, and sandbox refund submission. Merchant-specific acceptance is `PENDING_CONFIGURATION`. Existing saved references can be managed locally. Token enrollment needs the merchant configuration. [Provider exchanges and references](PAYMOB_INTEGRATION.md).

## Phase 12 providers

Manual subscription checkout and server inquiry reuse the existing payment adapter. Paymob remains PENDING_CONFIGURATION. New token enrollment, automatic billing and reminder delivery await merchant setup or product approval. BullMQ schedules expiration and reconciliation. Audit records provide a durable source for Phase 14 notifications.

## Phase 13 provider status

External payment acceptance remains PENDING_CONFIGURATION. Outbound execution remains PENDING_PROVIDER_CONFIGURATION. Paymob Send is a possible separate product subject to merchant enrollment. The application binds a disabled provider. A deterministic adapter exists only in the isolated tests. No transfers, real charges, bank verification or live callback verification occurred. [Official references and acceptance boundaries](PAYOUT_PROVIDER_INTEGRATION.md).

## Phase 14 Firebase Cloud Messaging (FCM) status

Firebase Cloud Messaging integration uses the official `firebase-admin` SDK (`firebase-admin/app` + `firebase-admin/messaging` HTTP v1 `sendEachForMulticast`, chunked at 500 tokens per batch, with APNs/Android platform payloads and permanent vs. retryable error classification). Legacy FCM endpoints are not used. Live push delivery to real Android/iOS devices remains `PENDING_CONFIGURATION` until a Firebase project and Service Account / ADC credentials are provisioned; local development and automated tests use the deterministic fallback provider (`FirebaseFcmPushProvider`). Local transactional emails are verified against Mailpit (`SMTP_HOST=localhost:1025`). See [Firebase FCM Integration](FIREBASE_FCM_INTEGRATION.md) and [Firebase Setup Guide](FIREBASE_SETUP_GUIDE.md).

## Phase 15 external service status

No new external providers were added in Phase 15. Administrator and doctor invitation emails reuse the existing `MailService` (verified locally via Mailpit). All prior external provider statuses remain unchanged: Paymob (`PENDING_CONFIGURATION`), FCM (`PENDING_CONFIGURATION`), doctor payout rail (`PENDING_PROVIDER_CONFIGURATION`), LiveKit production selection (`PEND-04`), and Google/Apple live OAuth (`PENDING_CONFIGURATION`). See [PRODUCTION_RELEASE_BLOCKERS.md](PRODUCTION_RELEASE_BLOCKERS.md).
