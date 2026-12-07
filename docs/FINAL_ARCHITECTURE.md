# Final Engineering Architecture — Naillix Backend

**Stack:** NestJS (TypeScript) · PostgreSQL 16 + Prisma ORM · Redis 7 + BullMQ · Socket.IO · Python FastAPI (AI Inference) · Private S3-Compatible Storage · Paymob · Firebase Cloud Messaging (FCM) · Swagger · Docker · GitHub Actions.

---

## 1. Backend Architecture & Module Boundaries
Modular Monolith in NestJS (`apps/api`) paired with an isolated Python FastAPI AI inference microservice (`apps/ai-service`).
- **Core Modules:** `auth`, `users`, `patients`, `doctors`, `verification`, `scans`, `appointments`, `consultations`, `chat`, `payments`, `subscriptions`, `settlements`, `notifications`, `billing`, `admin`, plus shared `common` (`prisma`, `redis`, `storage`, `logger`, `config`, `swagger`).
- **Boundary Rule:** Modules communicate via exported NestJS application services or internal domain events (`EventEmitter2` / BullMQ), never by reaching directly into another module's private Prisma queries when business invariants apply (e.g., `consultations` calls `payments` / `notifications` interfaces).

## 2. Database Normalization & Relationships
- **3NF Relational Core:** Separate `users` identity from role-specific `patient_profiles` and `doctor_profiles`.
- **1:N Sub-Entities:** `doctor_documents`, `doctor_availability`, `scan_images`, `scan_reviews`, `messages`, `settlement_items`, `oauth_accounts`, `otp_codes`, `refresh_tokens`, `password_history`.
- **1:1 Extensions:** `consultation_notes`, `consultation_ratings`, `invoices` (per `payment_id`), `notification_preferences`.
- **Retention & `ON DELETE` Rules:** `nail_scans`, `consultations`, `payments`, `subscriptions`, and `settlements` use `ON DELETE RESTRICT` against `users` so permanent account deletion (`DELETE /users/me`) executes soft-delete + PII anonymization rather than destroying financial/clinical audit history.

## 3. Database Indexes & Constraints
- **Double-Booking Prevention:** Partial unique index on `consultations`:
  `CREATE UNIQUE INDEX uq_doctor_active_slot ON consultations (doctor_id, scheduled_at) WHERE status IN ('pending_payment', 'pending', 'scheduled');`
- **Webhook Idempotency:** `UNIQUE (provider_txn_id)` on `payments`.
- **Composite Query Indexes:**
  - `nail_scans (patient_id, created_at DESC)` & `(ai_status, review_status)`
  - `consultations (doctor_id, status, scheduled_at)` & `(patient_id, status, scheduled_at)`
  - `messages (conversation_id, created_at DESC)`
  - `notifications (user_id, is_read, created_at DESC)`
- **Domain Check Constraints:** `CHECK (rating BETWEEN 1 AND 5)`, `CHECK (session_duration_min IN (15, 30, 45))`, `CHECK (end_time > start_time)`, `CHECK (amount_egp >= 0)`.
- **Dynamic Pricing Table (`plans`):** Plan prices (`Naillix Plus`, `Naillix Pro`, `AI Report`) are stored in a DB `plans` table (not hardcoded constants) so unconfirmed pricing can be updated without code changes.

## 4. Transaction Management
- Multi-step mutations run inside `prisma.$transaction(async (tx) => ...)` with `IsolationLevel.Serializable` or explicit row-level `SELECT ... FOR UPDATE` where contention exists:
  1. **Booking creation:** Lock availability check -> insert `consultations` (`pending_payment`) -> create `payments` (`pending`) -> enqueue 15-min expiration job.
  2. **Rescheduling:** Lock consultation row -> verify reschedule eligibility -> update `scheduled_at` (catching PostgreSQL `23505` unique violation -> HTTP `409 Conflict`).
  3. **Payment webhook confirmation:** Atomic update of `payments` -> activate `subscriptions` / `consultations` / `nail_scans.is_report_unlocked` -> generate `invoices` record.
  4. **Doctor rating submission:** Insert `consultation_ratings` -> recalculate `doctor_profiles.rating_avg` & `rating_count`.

## 5. Concurrent Appointment Booking
- **Slot Hold + TTL:** Initial booking creates `pending_payment` for up to 15 minutes; a BullMQ delayed job transitions unpaid holds to `canceled` so abandoned checkouts release the slot.
- **Unique Index Enforcement:** Two simultaneous requests for the same `(doctor_id, scheduled_at)` cannot both succeed—PostgreSQL rejects the second with `P2002` / `23505`, mapped cleanly to `409 Conflict` (`"This time is no longer available"`).

## 6. Authentication & Authorization
- **Auth Strategies:** Email + Argon2id password, Google OAuth (server-side JWKS ID token verification), Apple Sign In (Apple JWKS verification), 6-digit hashed Email OTP (10-min TTL, max 5 attempts).
- **RBAC Guards:** Global `JwtAuthGuard` + `@Roles('patient' | 'doctor' | 'admin')` guard.
- **Practice & Verification Gates:** `@RequireVerifiedDoctor()` and `@RequireActiveSubscription('naillix_pro')` guards block unverified or unsubscribed doctors from `/doctors/me/scans/*`, accepting consultations, and patient messaging.
- **Resource Ownership Guards:** Scoped checks ensure patients only see their own scans/appointments, and doctors only see scans/health profiles explicitly shared via consultation or review queue.

## 7. Refresh Token Rotation & Session Management
- Short-lived **JWT Access Token (15 min)** signed with RS256/HS256; **Refresh Token (7–30 days based on `rememberMe`)** stored SHA-256 hashed in `refresh_tokens`.
- Every `/auth/refresh` revokes the presented token and issues a new pair (`family_id` tracking). Presenting an already-revoked refresh token triggers **reuse detection** and revokes the entire token family + forces re-login.
- `DELETE /users/me` requires `currentPassword` verification, revokes all refresh tokens, and blacklists active JWTs in Redis until expiry.

## 8. Medical Data Privacy
- **Zero Public Exposure:** Medical images, health history, and clinical notes are never cached in public CDNs or logged in Pino/Winston HTTP logs (request/response PII redaction enabled).
- **Least-Privilege Doctor Access:** Doctors cannot browse arbitrary patients; access is scoped strictly to active/historical consultations or pending review assignments.
- **Retention & Anonymization [PENDING Legal Confirmation]:** On `DELETE /users/me`, `users` PII (`email`, `full_name`, `phone`, `avatar_url`) is anonymized and `status = 'deleted'`; medical/financial retention period awaits formal legal policy confirmation (`PENDING`).

## 9. Secure Medical Image Uploads
- Validate MIME type + magic bytes (`image/jpeg`, `image/png` for scans/IDs; `application/pdf` for licenses/certificates), max **10 MB** per file.
- Strip EXIF/GPS metadata via `sharp` before uploading to **Private S3-compatible bucket** with SSE-AES256 encryption.
- Serve images exclusively via short-lived **pre-signed GET URLs (5-min TTL)** after authorization checks.

## 10. AI Inference Integration
- NestJS uploads validated image keys/streams to internal Python FastAPI (`apps/ai-service`) over private network (`X-Internal-API-Key` + 15s timeout + circuit breaker).
- FastAPI runs two stages: (1) **Quality Gate** (blur/lighting/framing -> returns actionable failure reason if rejected), (2) **Inference** (`ai_status`, `ai_confidence`, `ai_findings`, recommendations).
- Every AI response includes mandatory non-diagnostic medical disclaimer metadata. Exact ML model weights/schema remain `[PENDING]`.

## 11. Background Job Processing (BullMQ + Redis)
Dedicated BullMQ queues with exponential backoff & dead-letter handling:
- `payments-hold-expiry`: Auto-cancel unpaid `pending_payment` consultations after 15 min.
- `notifications-dispatch`: Push (FCM) + Email (OTP, doctor invite, verification decisions, reminders).
- `reminders-scheduler`: 15-minute pre-consultation reminders (`Appointment starts soon`).
- `settlements-payout`: Weekly Tuesday doctor settlement calculation & retry job (Wednesday retry for failed payouts; bank rail `[PENDING]`).
- `pdf-generation`: Async invoice (`NLX-YYYY-NNNN`) & AI full-report PDF rendering.

## 12. Real-Time Messaging (Socket.IO + Redis Adapter)
- Authenticated WebSocket handshake verifies JWT access token on connection; Redis adapter enables horizontal scaling across API instances.
- Rooms scoped per `conversationId` after verifying `(patient_id === userId || doctor_id === userId)`.
- Supports text messages, private pre-signed image attachments (photo retakes), `message:read` receipts, and Redis-backed `online` / `last_seen` presence.

## 13. Payment Webhook Verification & Idempotency (Paymob)
- `POST /payments/paymob/webhook` verifies Paymob's **HMAC-SHA512** signature in constant time (`crypto.timingSafeEqual`) before parsing.
- Verifies `amount_cents` matches DB `payments.amount_egp * 100`.
- Deduplicates using `provider_txn_id` unique constraint + Redis lock so retried webhooks return `200 OK` idempotently without double-activating subscriptions or bookings.

## 14. Subscription Management
- Supports `Naillix Plus` (Patient) and `Naillix Pro` (Doctor) plans fetched dynamically from `plans` table.
- Cancellation sets `status = 'canceled'` and stops renewal while preserving access until `current_period_end`.
- Scheduled daily BullMQ job transitions expired subscriptions (`current_period_end < NOW()`) to `expired`.
- `PUT /subscriptions/me/payment-method` updates the Paymob tokenized card reference (`paymob_token`) without storing raw PAN/CVV.

## 15. Doctor Settlement Calculations
- Weekly Tuesday batch aggregates `consultations` with `status = 'completed'` (and confirmed `successful` non-refunded `payments`) not yet included in `settlement_items`.
- Platform fee currently `0 EGP` per Figma (`platform_fee_egp` stored per payment for configurability); payout rail integration marked `[PENDING]`.
- Failed settlements transition to `retrying` and trigger automatic next-business-day retry.

## 16. Error Handling
- Global NestJS `HttpExceptionFilter` normalizes all errors to:
  `{ statusCode, errorCode, message, details?, timestamp, requestId }`
- Maps Prisma errors cleanly (`P2002` -> `409 Conflict`, `P2025` -> `404 Not Found`) without leaking SQL queries or stack traces in production.

## 17. Logging & Monitoring
- Structured JSON logging via `nestjs-pino` with `X-Request-Id` correlation ID across NestJS, BullMQ jobs, and FastAPI AI calls.
- Redact `Authorization`, `password`, `currentPassword`, `token`, `otp`, and medical fields from logs.
- Health endpoints: `GET /health/live` (process up) and `GET /health/ready` (PostgreSQL + Redis + S3 + AI service reachability).

## 18. API Versioning
- URI prefix versioning: `/api/v1/...` configured globally in NestJS (`app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' })`).
- OpenAPI/Swagger UI mounted at `/api/docs` (disabled or basic-auth protected in production).

## 19. Unit, Integration & E2E Testing
- **Unit (Jest):** Pure business logic (slot calculation, 2-hour cancellation rule, settlement aggregation, HMAC verification, RBAC guards).
- **Integration (Jest + Testcontainers/Docker Postgres & Redis):** Prisma transactions, `409 Conflict` concurrent booking, Paymob webhook idempotency.
- **E2E (Supertest):** Full HTTP + WebSocket flows using **synthetic/anonymized test fixtures only** (never real patient data).

## 20. Scalability & Deployment
- Stateless NestJS API containers behind HTTPS load balancer/reverse proxy (Nginx/Cloudflare) + Redis Socket.IO adapter allow horizontal replica scaling.
- Heavy AI inference isolated in Python FastAPI workers scaled independently based on GPU/CPU queue depth.

## 21. Development & Production Environments
- **Development:** Docker Compose (`postgres:16`, `redis:7`, `minio` S3, `mailpit` SMTP, `ai-service` FastAPI, `api` NestJS hot-reload).
- **Production:** Managed PostgreSQL (automated daily backups + PITR), Managed Redis, S3/R2 private bucket, containerized NestJS + BullMQ worker + FastAPI AI service deployed via GitHub Actions CI/CD.

## 22. External Service Costs & Dependencies
- **Zero/Low Cost for Dev/Graduation:** PostgreSQL, Redis, MinIO/R2 (free tier), FCM (free), Google OAuth (free), Resend (3k/mo free), Paymob Sandbox (free), LiveKit Cloud free tier (or self-hosted LiveKit).
- **Paid at Production Scale:** Paymob transaction fees, Apple Developer ($99/yr for Sign in with Apple), GPU hosting for AI inference, managed DB/Redis hosting, and payout rail fees (`[PENDING]`).
