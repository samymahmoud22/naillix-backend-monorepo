# Implementation Plan — Naillix Backend (Second-Pass Audited)

## Phase 1: Foundation, Identity & Auth (Weeks 1–2)
- Bootstrap NestJS/TypeScript (or FastAPI) project, PostgreSQL 16, Redis, BullMQ, Docker Compose, and CI linting/tests.
- Create initial DB migrations for `users`, `oauth_accounts`, `otp_codes`, `refresh_tokens`, `password_history`, `audit_logs`.
- Implement `/auth/*` (Register, Email OTP, Login, Refresh, Logout, Google/Apple OAuth, Forgot/Reset/Change Password) and `DELETE /users/me`.

## Phase 2: Profiles, Verification & Object Storage (Weeks 3–4)
- Configure S3/R2 private bucket + pre-signed URL service + EXIF stripping.
- Implement `patient_profiles`, `doctor_profiles`, `doctor_documents`, and `doctor_availability`.
- Implement `/patients/me`, `/doctors/me`, `/doctors/me/documents`, `/doctors/me/availability`, and `/doctors` search/directory.

## Phase 3: AI Nail Scans & Doctor Scan Reviews (Weeks 5–6)
- Build Python AI Inference microservice (Quality Gate + Nail Condition Model + PDF report generator).
- Implement `nail_scans`, `scan_images`, `scan_reviews` and `/scans/*`, `/doctors/me/scans/*` endpoints.

## Phase 4: Consultations, Rescheduling & Telehealth (Weeks 7–8)
- Implement `consultations`, `consultation_notes`, `consultation_ratings` with `UNIQUE(doctor_id, scheduled_at)` partial index and slot-hold TTL job.
- Implement booking, accept/decline, zero-fee rescheduling (`409 Conflict` handling), 2-hour cancellation check, consultation notes, ratings, and LiveKit/Agora video token endpoint.

## Phase 5: Real-Time Messaging & Notifications (Week 9)
- Implement `conversations`, `messages`, `notifications`, `notification_preferences`.
- Build Socket.IO + Redis Pub/Sub real-time chat gateway (text, image attachments, read receipts, online/last-seen presence) and FCM/email notifications.

## Phase 6: Paymob Billing, Subscriptions & Admin Portal (Weeks 10–12)
- Integrate Paymob (Bank Card, Mobile Wallets, Aman/Masary/valU, Card Tokenization, HMAC Webhooks, Refunds).
- Implement `subscriptions` (`Naillix Plus`, `Naillix Pro`), `invoices`, `billing` history, and `PUT /subscriptions/me/payment-method`.
- Implement Admin Portal endpoints (`/admin/dashboard`, `/admin/payments`, `/admin/payments/:id/refund`, `/admin/doctors/*`, `/admin/settlements/*`, `/admin/patients/:id`) and automated Tuesday settlement payout job.
- Full integration test suite, security audit, and staging deployment.

