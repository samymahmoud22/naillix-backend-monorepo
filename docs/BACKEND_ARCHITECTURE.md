# Backend Architecture — Naillix (Second-Pass Audited)

## 1. Architectural Style
A **Modular Monolith** API server backed by **PostgreSQL**, **Redis**, **S3-compatible Object Storage**, a **Python AI Inference Microservice**, and a **Background Job Queue** (BullMQ). This keeps deployment simple for MVP/graduation while cleanly isolating CPU/GPU-heavy ML inference and asynchronous webhooks/payouts.

---

## 2. Core Modules

1. **Identity, OAuth & RBAC Module:**
   - Email/Password (Argon2id), Google OAuth, Apple Sign In, 6-digit Email OTP verification/password reset, JWT access + rotating refresh tokens, and permanent account deletion (soft-delete + PII anonymization).
   - Strict role guards: `patient`, `doctor` (plus `verified` + `Naillix Pro` practice gates), and `admin`.
2. **Profiles & Doctor Verification Module:**
   - Patient health records (allergies, conditions, inherited cardiology conditions, medications).
   - Doctor professional profiles, clinic details, pricing, session durations, weekly availability slots, and 3-document verification workflow (`medical_license`, `national_id`, `specialty_certificate`).
3. **AI Nail Scan & Quality Gate Module:**
   - Multi-photo upload (1–3 mobile / 1–10 web, <= 10 MB each) directly via pre-signed URLs or multipart upload.
   - Calls Python AI Inference Service: (a) Image quality check (blur, brightness, nail framing), (b) Nail condition classifier returning `healthy` / `monitor` / `see_a_doctor`, confidence %, detected conditions, and recommendations.
   - Supports PDF report generation (`Download PDF`) and entitlement checks (`Naillix Plus` or 149 EGP unlock).
4. **Consultations, Rescheduling & Telehealth Module:**
   - Atomic slot reservation (`UNIQUE(doctor_id, scheduled_at)` partial index) for booking and zero-fee rescheduling (`409 Conflict` on collision).
   - Video room token generation (LiveKit / Agora) unlocked 5 minutes before `scheduled_at`.
   - Structured clinical consultation notes & post-visit patient ratings.
5. **Real-Time Messaging & Presence Module:**
   - WebSocket gateway (Socket.IO backed by Redis Pub/Sub) for 1:1 chat, online/last-seen status, read receipts, favorite threads, and photo-retake attachments.
6. **Payments, Paymob, Billing & Settlements Module:**
   - Paymob Checkout integration: Bank Card (Visa/Mastercard/Meeza), Mobile Wallets (Vodafone/Orange/Etisalat/WE Pay), and Kiosk/Installments (Aman/Masary/valU).
   - Saved card tokenization (`payment_methods`), subscription auto-renewal & cancellation, invoice PDF generation, Admin refunds, and weekly **Tuesday Doctor Settlements** with automatic next-day retry on failure.
7. **Notification & Audit Module:**
   - Multi-channel dispatch (FCM/APNs push + transactional email + in-app notification feed) honoring user preferences while keeping security/payment alerts enforced.
   - Immutable `audit_logs` for admin actions, refunds, license approvals, and medical record access.

---

## 3. Data Flow: Booking & Rescheduling Concurrency
1. Patient selects doctor + date/time -> API checks `doctor_availability` minus existing `pending`/`scheduled` consultations.
2. On booking, a `pending_payment` consultation holds the slot briefly (e.g., 15-min TTL via BullMQ) until Paymob webhook confirms `successful` -> transitions to `pending` (awaiting doctor acceptance) or `scheduled`.
3. On reschedule, API runs inside a serializable/row-locked DB transaction updating `scheduled_at` and catching unique constraint violations (`23505`) to return `409 Conflict` without touching existing payment.

