# Requirements-to-Test Traceability Matrix — Phase 17

| Req ID | Feature / Workflow | Automated Tests | Classification |
|---|---|---|---|
| FR-01..04 | Registration, OTP, Login, Refresh Rotation, Logout, Password Reset | `password.service.spec`, `jwks-oauth.verifier.spec`, `auth.e2e-spec` | `VERIFIED` (OAuth live keys `PENDING_CONFIGURATION`) |
| FR-05..07 | User Profile, Preferences, Account Deletion (`TASK-04.3` OAuth Re-Auth) | `users.e2e-spec`, `security-hardening.e2e-spec`, `patients-doctors.e2e-spec` | `VERIFIED` (OAuth live test `PENDING_CONFIGURATION`) |
| FR-08..13 | AI Nail Scan Upload, Quality Gate, Inference, Preview, PDF Report, History | `inference.client.spec`, `scan-worker.int-spec`, `scans.e2e-spec`, 19 FastAPI `pytest` | `VERIFIED` (Clinical thresholds `PENDING_CLINICAL_VALIDATION`) |
| FR-14..16 | Doctor Onboarding, Verification Docs, Admin Review, Availability | `verification-state.policy.spec`, `storage.int-spec`, `verification.e2e-spec` | `VERIFIED` (Prod ClamAV sidecar `PENDING_CONFIGURATION`) |
| **FR-17 (`TASK-07.2`)** | Standalone Doctor Scan Review Write & Photo Retake Queue | Linked reads verified only; standalone write/retake queue not implemented | **`PENDING_IMPLEMENTATION`** (Preserved release blocker) |
| FR-18..23 | Slots, Booking Concurrency (10/25/50), Reschedule/Cancel, Consultations, Notes, Ratings, LiveKit | `schedule.spec`, `consultation-policy.spec`, `video-provider.spec`, `appointments/consultations/concurrency.int-spec`, `appointments/consultations.e2e-spec` | `VERIFIED` (Prod LiveKit/TURN `PENDING_CONFIGURATION`) |
| FR-24 | Private Chat & Multi-Instance Socket.IO | `chat.contract.spec`, `chat.int-spec`, `chat.e2e-spec`, `verify-chat-processes.cjs` | `VERIFIED` (Retention `PENDING_BUSINESS_APPROVAL`) |
| FR-25 | Notifications Center, Preferences, FCM Adapter, Mailpit, Socket.IO `/notifications` | `notification-*.spec`, `firebase-fcm.provider.spec`, `notifications.int-spec`, `notifications.e2e-spec`, `verify-notification-processes.cjs` | `VERIFIED` (Live FCM `PENDING_CONFIGURATION`; reminders `PENDING_BUSINESS_APPROVAL`) |
| FR-26..30 | Payments, Paymob HMAC, Refunds, Invoices, Plans, Subscriptions, Entitlements | `payment-policy.spec`, `payment-provider.spec`, `subscription-policy.spec`, `payments/subscriptions/concurrency.int-spec`, `payments/subscriptions.e2e-spec` | `VERIFIED` (Paymob live `PENDING_CONFIGURATION`; prices `PENDING_BUSINESS_APPROVAL`) |
| FR-31..34 | Admin Dashboard, Granular RBAC, Invitations, MFA, Suspension, Settlements, Audit, CSV | `admin-permissions.spec`, `totp.util.spec`, `settlement-policy.spec`, `admin/settlements.int-spec`, `admin/settlements/security-hardening.e2e-spec` | `VERIFIED` (Commission `PENDING_BUSINESS_APPROVAL`; payout rail `PENDING_CONFIGURATION`) |
