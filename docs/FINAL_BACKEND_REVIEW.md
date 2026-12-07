# Final Backend Review — Naillix

**Audit Scope:** All 5 Figma pages (`page_01`–`page_05`), 259 top-level Figma sections/frames, and all 12 backend documentation files.

---

## 1. Executive Summary & Audit Verdict

The first-pass documentation captured the core Patient and Doctor mobile flows from `page_01`, but missed critical subsystems located in `page_02`, `page_03`, `page_04`, and `page_05`. After reviewing every extracted page and frame, **all identified gaps have been reconciled** across the schema, API specification, architecture, and security docs.

**Overall Readiness:** **Architecture Complete — 4 Product Decisions Required Before Sprint 1** (detailed in `MISSING_REQUIREMENTS.md`).

---

## 2. Major Findings Corrected in Second Pass

| # | Area | Finding in Second-Pass Audit | Resolution Applied |
| :---: | :--- | :--- | :--- |
| 1 | **Admin Portal (`page_03` Sec 6, `page_05` Sec 4/12/18–26)** | Complete Admin portal (Dashboard, Payments, Refunds, Tuesday Settlements, Doctor Verification with 3 docs, Suspend/Invite Doctor, Patient Detail, Account Roles) was missing from `API_ENDPOINTS.md` & `DATABASE_SCHEMA.md`. | Added full `/admin/*` API group, `doctor_documents`, `settlements`, `settlement_items`, `audit_logs`, and `admin` role guards. |
| 2 | **Dual AI Monetization (`page_01` vs `page_03`/`page_05`)** | `page_01` uses `Naillix Plus` (199/mo, 1,790/yr); `page_03`/`page_05` use 149 EGP pay-per-report (`AI analysis report`) with free preview. | Added `is_report_unlocked` to `nail_scans`, `ai_report` to `payments.entity_type`, and unified entitlement rule; flagged conflict in `MISSING_REQUIREMENTS.md`. |
| 3 | **Doctor Pricing (`page_05` Sec 37–39)** | `Naillix Pro` yearly price (`5,390 EGP`) and monthly price (`599 EGP`) confirmed in `page_05`. | Documented exact pricing in `SYSTEM_REQUIREMENTS.md` and `API_ENDPOINTS.md`. |
| 4 | **Multi-Photo Scans & Symptoms (`page_01`, `page_02`, `page_05` Sec 46)** | Scans support multiple photos (up to 3 mobile, up to 10 web), optional symptoms, genetic diagnosis flag (`Yes/No/Not sure`), and patient note. | Normalized `scan_images` table (1:N with `nail_scans`) and added `symptoms`, `genetic_diagnosis_flag`, `patient_note`. |
| 5 | **Account Deletion & Rescheduling (`page_04` Sec 42–43, `page_05` Sec 47–48, `page_02` Item 129)** | Password-confirmed permanent account deletion and zero-fee Video/Clinic rescheduling with slot conflict handling (`409`) were missing. | Added `DELETE /users/me`, `POST /consultations/:id/reschedule`, `UNIQUE(doctor_id, scheduled_at)` partial index, and soft-delete/anonymization strategy. |
| 6 | **Billing, Invoices & Card Update (`page_04` Sec 36/39, `page_05` Sec 41/43)** | Billing history, downloadable invoices (`NLX-2026-1127`), and updating saved Paymob card were missing. | Added `payment_methods`, `invoices`, `/billing/invoices`, and `PUT /subscriptions/me/payment-method`. |
| 7 | **OAuth & OTP Flows (`page_01` Sec 1, `page_04` Sec 40)** | Google/Apple OAuth, 6-digit OTP verification/resend, and password-history rules were missing. | Added `oauth_accounts`, `otp_codes`, `password_history`, `refresh_tokens`, and `/auth/*` endpoints. |
| 8 | **Doctor Clinical Notes, Photo Retake & Ratings** | Doctor `Consultation notes` (impression + follow-up), `Request new photo` (5 reason tags), and patient `Rate consultation` were missing from DB/APIs. | Added `scan_reviews`, `consultation_notes`, `consultation_ratings`, and corresponding endpoints. |

---

## 3. Database-to-API Cross-Check Summary

Every table in `DATABASE_SCHEMA.md` now maps directly to API endpoints, and every API endpoint has backing persistence:
- **No orphan tables:** All 22 tables are actively read/written by documented endpoints or background jobs (`settlements` Tuesday batch, `refresh_tokens` rotation, `audit_logs` middleware).
- **Double-booking prevention:** Enforced at the PostgreSQL layer via partial unique index `UNIQUE (doctor_id, scheduled_at) WHERE status IN ('pending', 'scheduled')`.
- **Financial & Medical Integrity:** `ON DELETE RESTRICT` on `nail_scans`, `consultations`, `payments`, and `subscriptions` ensures `DELETE /users/me` anonymizes PII instead of destroying financial/clinical audit trails.

---

## 4. Confirmed vs. Assumed Separation

- **Confirmed from Figma:** All UI screens, roles (`Patient`, `Doctor`, `Admin`, `Guest`), EGP prices (`199`, `1,790`, `599`, `5,390`, `149`, `250`, `500`), Paymob payment methods (`Visa/Mastercard/Meeza`, `Vodafone/Orange/Etisalat/WE Pay`, `Aman/Masary/valU`), `0 EGP` platform fee, weekly Tuesday doctor settlements, 2-hour free cancellation policy, and 5-minute pre-call video window.
- **Assumed (Technical Design):** PostgreSQL + Redis + BullMQ stack, Argon2id hashing, JWT + rotating refresh tokens, S3 pre-signed URLs, LiveKit/Agora for video, and Paymob HMAC verification details.
