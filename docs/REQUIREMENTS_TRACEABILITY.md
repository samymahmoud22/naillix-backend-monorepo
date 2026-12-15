# Requirements Traceability Matrix — Naillix

## Phase 09 implementation evidence

| Requirement | Implementation | Evidence |
| --- | --- | --- |
| FR-19 paid requests and linked scan access | Accept/decline and guarded scan/PDF routes | Concurrent decisions, unrelated users, missing verification and owner/report restrictions |
| FR-22 clinic/video consultation and notes | Clinical start, final notes, token issuance and attendance | Clinic completes offline from SFU. Two authorized synthetic clients exchange audio/video through the gateway. |
| FR-23 ratings | Submit/read rating and doctor aggregate | Simultaneous submissions for two completed visits and a duplicate |
| FR-17 standalone queue/review/retake | Existing authorized linked reads | Standalone writes belong to TASK-07.2 and remain open |

See the [Phase 09 report](PHASE_09_REPORT.md).

## Phase 08 implementation evidence

| Screen or requirement | Entry point | Verification |
| --- | --- | --- |
| Doctor profile and choose date/time, FR-16 and FR-18 | Existing weekly availability and GET /doctors/:id/slots | Eligibility, DST, day boundaries, occupied slots and UTC display |
| Confirm clinic/video booking, FR-18 | POST /consultations | Server price, unpaid hold, scan ownership, five-way race, retry and expiry |
| Appointment lists and details, FR-20..23 | GET /consultations and GET /consultations/:id | Participant scope, doctor history, local today, filters and terminal records |
| Reschedule/cancel, FR-20 and FR-21 | POST /consultations/:id/reschedule and /cancel | Competing moves, old time on failure, zero additional fee, slot release and audit |
| Checkout, calls, reminders and refunds | Committed booking journal and payment metadata | Delivery and verified payment transitions depend on later phases and PEND-06 |

The [Phase 08 report](PHASE_08_REPORT.md) identifies the suites and exact counts.

## Phase 07 implementation evidence

| Requirement | Implementation and evidence | Remaining dependency |
| --- | --- | --- |
| FR-09, upload flow | ScansController and private StorageService. Scan E2E covers mobile/web limits, ownership and concurrent uploads. | Unified client policy under PEND-03 |
| FR-10, capture quality | Sharp sanitization and FastAPI decode/quality gate. Pytest covers corrupt, oversized, flat and low-focus synthetic images. | Approved focus/lighting/framing policies |
| FR-11 and FR-12, screening and report | Verified border95 adapter, BullMQ worker, per-image output, version, preview and entitlement-protected PDF. | Clinical calibration, triage mapping and final PEND-01 monetization |
| FR-13, history | Search, filters, pagination, scoped details and soft deletion. | Attaching a scan to a new consultation belongs to the booking workflow |
| FR-17, clinical review | Only authorized reads of existing linked records. | Assignment, review submission and retake messaging deferred |

Maps every screen group across all 5 Figma pages to Functional Requirements and Backend API Endpoints.

| Figma Source (Page / Section) | Screen(s) | Req ID | Backend API Endpoint(s) | DB Table(s) |
| :--- | :--- | :--- | :--- | :--- |
| P1 Sec 18–19; P2 36,133; P5 45 | Naillix Landing Page (Web/Mobile, EN/AR) | — | Static/Public SSR + `GET /plans` | — |
| P1 Sec 1; P2 49–59; P4 1,9,40; P5 1,31–32,44 | Role Selection, Sign Up, Sign In, Apple/Google OAuth, Forgot/OTP/Reset Password | FR-01..04 | `POST /auth/register`, `/auth/oauth/*`, `/auth/verify-email`, `/auth/resend-otp`, `/auth/login`, `/auth/refresh`, `/auth/forgot-password`, `/auth/reset-password` | `users`, `oauth_accounts`, `otp_codes`, `refresh_tokens`, `password_history` |
| P1 Sec 2; P2 56; P4 2,10 | Complete Profile (Patient) *(Implemented — Phase 05)* | FR-07 | `GET /patients/me`, `PUT /patients/me`, `POST /patients/me/avatar` | `users`, `patient_profiles`, `audit_logs` |
| P1 Sec 2; P2 37,75,85; P3 1; P4 2,10,41; P5 5,46 | Patient Home, Scan Capture, Review Photos (Symptoms + Genetic History), Analyzing, Scan Result, Full AI Report | FR-08..12 | `GET /patients/me`, `POST /scans`, `GET /scans/:id`, `GET /scans/:id/pdf` | `nail_scans`, `scan_images` |
| P1 Sec 3; P2 76; P4 4,11; P5 2 | Scans History, Scan Details, Filter & Search | FR-13 | `GET /scans`, `GET /scans/:id`, `DELETE /scans/:id` | `nail_scans`, `scan_images`, `scan_reviews` |
| P1 Sec 3,12; P3 2–3; P4 4,23; P5 2,15–16 | Doctors Directory, Doctor Profile, Clinic Profile *(Directory & Detail Implemented — Phase 05)*; Choose Date/Time, Confirm Booking *(Phase 08/11)* | FR-18 | `GET /doctors`, `GET /doctors/:id`, `POST /consultations`, `POST /payments/checkout` | `doctor_profiles`, `doctor_availability`, `subscriptions`, `consultation_ratings` |
| P1 Sec 3,21–26; P3 3; P4 4,23,42–43; P5 13,47–48 | Appointments (Upcoming/Completed/Canceled), Details, **Reschedule (Video/Clinic)**, Cancel, Rate Consultation | FR-20..23 | `GET /consultations`, `GET /consultations/:id`, `POST /consultations/:id/reschedule`, `POST /consultations/:id/cancel`, `POST /consultations/:id/rating` | `consultations`, `consultation_ratings` |
| P1 Sec 3,11; P3 2; P4 4,22; P5 7–8 | Waiting Room, Video Consultation, Connection Lost | FR-22 | `POST /consultations/:id/video-token` | `consultations` |
| P1 Sec 4,7; P4 5,8,12,15; P5 10,13,17,30 | Messages List (All/Unread/Favorites) & Real-Time Chat Room | FR-24 | `GET /conversations`, `GET/POST /conversations/:id/messages`, `PATCH /conversations/:id/favorite`, `POST /conversations/:id/read` + WebSocket | `conversations`, `messages` |
| P1 Sec 2,5,7; P4 2,6,8,36; P5 13,17,18,22–25,41 | Notifications Feed & Notification Settings | FR-25 | `GET /notifications`, `POST /notifications/read-all`, `GET/PUT /notifications/preferences` | `notifications`, `notification_preferences` |
| P1 Sec 5; P2 88,129–132; P4 6,13,42–43; P5 9,22,47–48 | Patient Profile, Personal/Health Info, Change Password, Language, Legal/Support, Log Out, **Delete Account** | FR-04..07 | `GET /auth/me`, `PATCH /users/me`, `PATCH /users/me/avatar`, `PATCH /users/me/preferences`, `GET/PUT /users/me/notification-preferences`, `POST /auth/change-password`, `POST /auth/logout`, `DELETE /users/me` | `users`, `notification_preferences`, `patient_profiles`, `refresh_tokens`, `audit_logs` |
| P1 Sec 6,10; P2 55,57,121; P4 7,14,37; P5 31 | Doctor Onboarding (Profile, Avatar, Fees — Phase 05) + Document Uploads, Verification & Resubmission *(Implemented — Phase 06)* | FR-14..15 | `GET /doctors/me`, `PUT /doctors/me`, `POST /doctors/me/avatar`, `GET/POST /doctors/me/documents*`, `GET/POST /doctors/me/verification*` | `doctor_profiles`, `doctor_documents`, `audit_logs` |
| P1 Sec 6–7,13; P3 4; P4 7–8,24; P5 3,11,33 | Doctor Home (`GET /doctors/me` stats Implemented — Phase 05), Pending Scans Review, Compare Previous *(Phase 07)* | FR-17 | `GET /doctors/me`, `GET /doctors/me/scans/pending`, `POST /doctors/me/scans/:scanId/review` | `nail_scans`, `scan_reviews` |
| P1 Sec 7,13; P3 4; P4 8,24,37; P5 3,11,23–24,42 | Availability & Pricing *(Implemented — Phase 05)*; Requests, Schedule, Notes, Earnings, Payments *(Phases 08–12)* | FR-16,19,22 | `GET /doctors/me/availability`, `PUT /doctors/me/availability`, `GET /consultations`, `GET /doctors/me/earnings` | `consultations`, `consultation_notes`, `doctor_availability`, `settlements` |
| P1 Sec 9–10,14–17; P2 120,123–124; P3 1,5; P4 18–21,28–36,39; P5 5–6,34–43 | `Naillix Plus` / `Naillix Pro` / `149 EGP Report`, Paymob Checkout (Card/Wallet/Aman·Masary·valU), Outcomes, Cancel, **Billing History, Invoices, Update Card** | FR-26..30 | `GET /plans`, `GET /subscriptions/me`, `POST /subscriptions/cancel`, `PUT /subscriptions/me/payment-method`, `GET /billing/invoices*`, `POST /payments/checkout`, `/paymob/webhook`, `GET /payments/:ref` | `subscriptions`, `payment_methods`, `payments`, `invoices` |
| P3 Sec 6; P5 4,12,18–21,25–26 | **Admin Portal:** Doctor Verification Queue, Detail, Document Download, Approve/Changes/Reject & History *(Implemented — Phase 06)*; Payments, Refunds, Settlements, Invite, Suspend, Patient Detail *(Phase 11–15)* | FR-31..34 | `GET /admin/doctors`, `GET /admin/doctors/:id`, `GET /admin/doctors/:id/documents/:documentId/download`, `POST /admin/doctors/:id/verify`, `GET /admin/doctors/:id/verification-history` *(Phase 06)*; remaining admin endpoints in Phase 15 | `doctor_profiles`, `doctor_documents`, `audit_logs`, `payments`, `settlements` |

## FR-24 implementation evidence

Patient Messages (page 01 section 4) and Doctor Schedule/Messages (page 01 section 7) map to the conversation controller, membership policy, image service, socket gateway and persisted receipts. The isolated chat E2E suite exercises these contracts on two listeners with three roles in the scenario. See [Phase 10 evidence](PHASE_10_REPORT.md).

## Phase 11 traceability

| Requirement | Implementation | Validation |
|---|---|---|
| TASK-11.1 checkout, HMAC and idempotency | PaymentsModule, PaymobAdapter, PaymentReconciliationService | payment-policy.spec, payments.int-spec, payments.e2e-spec |
| Billing, refund and receipt privacy | BillingService and RefundService | Owned PDF, cross-user denial, concurrent and partial refunds |
| Merchant acceptance, token enrollment | Egyptian test account configuration | PENDING_CONFIGURATION |

[Phase 11 verification](PHASE_11_REPORT.md).

## Phase 12 coverage

TASK-12.1 and FR-26 through FR-30 map mobile purchase, yearly, cancellation, invoice and method screens to the plans and subscriptions controllers, payment confirmation, EntitlementService and SubscriptionRecovery. The subscription policy, integration and E2E suites cover calendar arithmetic, ownership, verified activation, replay, expiry, renewal, cancellation and admin controls. [Catalog](SUBSCRIPTION_PLANS_MATRIX.md) · [API contract](SUBSCRIPTIONS_MODULE.md).

## Phase 13 coverage

FR-33 and TASK-13.1 map doctor earnings, payment history, masked destination, Tuesday settlements, details and Wednesday retry to SettlementsModule. The new policy, integration and HTTP suites cover rounding, role and ownership gates, exact accruals, payout attempts, refunds and restart recovery. PEND-05 remains open. [Screen evidence and limitations](FINANCIAL_REQUIREMENTS_MATRIX.md) and [test report](PHASE_13_REPORT.md).

## Phase 14 coverage

FR-25 and TASK-14.1 map the Notification Center, unread badges, notification preferences, device token lifecycle, transactional email dispatch, and `/notifications` realtime updates to `NotificationsModule`. Unit, PostgreSQL/Redis integration, HTTP/Socket.IO E2E, Mailpit, and two-process Redis adapter tests verify idempotency, privacy redaction, preference routing, mandatory security/payment enforcement, device rotation/logout cleanup, and crash recovery. Live Firebase push delivery remains `PENDING_CONFIGURATION` and reminder intervals remain disabled pending product approval. See [Notification Requirements Matrix](NOTIFICATION_REQUIREMENTS_MATRIX.md) and [Phase 14 report](PHASE_14_REPORT.md).

## Phase 15 coverage

FR-31 through FR-34 and TASK-15.1 map the Admin Portal (Dashboard KPIs, Financial Overview, Patient Detail, Doctor & Verification Queue, Account Suspension, Invitations, Role Management, Operational Views, Audit Logs, and Sanitized CSV Exports) to `AdminModule` while reusing existing Verification, Payments, Plans, and Settlements controllers. Unit, PostgreSQL/Redis integration, synthetic performance benchmarks, and live multi-role E2E suites verify least-privilege enforcement, immediate role revocation, anti-escalation, medical/financial privacy boundaries, and formula-safe exports. See [Admin Requirements Matrix](ADMIN_REQUIREMENTS_MATRIX.md) and [Phase 15 report](PHASE_15_REPORT.md).

## Phase 16 security hardening coverage

TASK-16.1 and TASK-04.3 implement Helmet HTTP security headers, 256kb JSON payload limits (`413`), production CORS/credential validation, RFC 6238 Admin TOTP MFA + recovery codes + `@RequireRecentMfa()` step-up enforcement, verified OAuth recent reauthentication for passwordless account deletion, and ClamAV `INSTREAM` + EICAR fail-closed malware scanning. See [Security Audit Report](SECURITY_AUDIT_REPORT.md), [Vulnerability Register](VULNERABILITY_REGISTER.md), and [Phase 16 report](PHASE_16_REPORT.md).

## Phase 17 release validation coverage

TASK-17.1 validates cross-role journeys, 10/25/50-client booking concurrency, 20x financial concurrency + append-only ledger enforcement, PostgreSQL `EXPLAIN ANALYZE` plans, local HTTP baseline/spike & Socket.IO load, OpenAPI contract export (`docs/openapi-v1.json`), and PostgreSQL backup/restore parity. `TASK-07.2` remains explicitly preserved as `PENDING_IMPLEMENTATION`. See [Requirements-to-Test Matrix](REQUIREMENTS_TEST_MATRIX.md) and [Phase 17 report](PHASE_17_REPORT.md).
