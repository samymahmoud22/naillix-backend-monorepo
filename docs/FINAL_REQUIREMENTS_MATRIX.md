# Naillix Backend — Final Requirements Traceability Matrix

| Domain | Confirmed Requirements | Primary Endpoints | Verification Status |
| :--- | :--- | :--- | :--- |
| **Authentication & Sessions** | Register, OTP verify, Login, Rotating Refresh, Reuse Detection, Forgot/Reset/Change Password, Logout/All | `/api/v1/auth/*` | `VERIFIED` (OAuth live keys `PENDING_CONFIGURATION`) |
| **Users & Lifecycle** | Profile, Preferences, Notification Prefs, Password/OAuth-Reauth Account Deletion | `/api/v1/users/me*` | `VERIFIED` |
| **Patients & Doctors** | Health Profile, Doctor Profile, Verified+Pro Directory, Weekly Availability, Private Avatars | `/api/v1/patients/me*`, `/api/v1/doctors*` | `VERIFIED` |
| **Doctor Verification** | National ID/License/Certificate Uploads, State Machine, Admin Review/Approve/Reject/Resubmit | `/api/v1/doctors/me/verification*`, `/api/v1/admin/doctors*` | `VERIFIED` |
| **AI Nail Scanning** | Idempotent Multipart Scans, Private Storage, Async Worker, FastAPI Contract, Entitled PDF Report | `/api/v1/scans*` | `VERIFIED` (Clinical validation `PENDING_CLINICAL_VALIDATION`) |
| **Doctor Scan Reviews (`TASK-07.2`)** | Verified+Pro Pending Queue, Clinical Review, Photo Retake Request (5 Figma Tags), Review History, Notifications | `/api/v1/doctors/me/scans/pending`, `/api/v1/doctors/me/scans/:scanId/review`, `/api/v1/scans/:id/reviews` | `VERIFIED` (Completed Phase 18) |
| **Appointments & Booking** | Cairo Slots, Concurrency-Safe Hold, Reschedule (0 EGP), Cancel (2h Policy) | `/api/v1/doctors/:id/slots`, `/api/v1/consultations*` | `VERIFIED` |
| **Consultations & Telehealth** | Accept/Decline, Start, LiveKit Video Token & Webhook, Notes, Ratings | `/api/v1/consultations/:id/*`, `/api/v1/video/*` | `VERIFIED` (Prod TURN `PENDING_CONFIGURATION`) |
| **Real-Time Chat** | Consultation-Scoped Threads, Attachments, Read Receipts, Favorites, Redis Socket.IO | `/api/v1/conversations*`, `/socket.io/` | `VERIFIED` |
| **Payments & Refunds** | Server-Priced Checkout, HMAC Webhook Verification, Idempotency, Admin Refunds, Receipts | `/api/v1/payments*`, `/api/v1/admin/payments*` | `VERIFIED` (Paymob live keys `PENDING_CONFIGURATION`) |
| **Subscriptions & Entitlements** | Configurable Plans, Plus/Pro Lifecycle, Centralized `EntitlementService`, Invoices | `/api/v1/plans*`, `/api/v1/subscriptions*`, `/api/v1/billing/invoices*` | `VERIFIED` (Final prices `PENDING_BUSINESS_APPROVAL`) |
| **Doctor Settlements & Ledger** | Append-Only Ledger, Weekly Tuesday Batches, Encrypted IBAN, Approval Workflow | `/api/v1/doctors/me/earnings`, `/api/v1/doctors/me/settlements*`, `/api/v1/admin/settlements*` | `VERIFIED` (Payout rail `PENDING_PROVIDER_CONFIGURATION`) |
| **Notifications** | 49 Bilingual Templates, Durable Outbox, BullMQ Delivery, Encrypted FCM Tokens, Mailpit SMTP, Multi-Instance WS | `/api/v1/notifications*` | `VERIFIED` (Live FCM `PENDING_CONFIGURATION`) |
| **Admin Portal & Security** | 8 Roles, 26 Permissions, Mandatory Prod TOTP MFA, Step-Up Guard, Audit Logs, CSV Exports | `/api/v1/admin/*` | `VERIFIED` |
