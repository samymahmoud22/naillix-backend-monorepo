# Notification Requirements Matrix — Naillix

Distinguishes confirmed requirements, Figma-derived requirements, implemented behavior, and pending business decisions.

## 1. Event-to-Requirement Matrix

| Domain | Event(s) | Recipient(s) | Category | Channels | Pref Toggle | Mandatory | Privacy Class | Status |
|---|---|---|---|---|---|---|---|---|
| **Auth / Security** | `password_changed`, `password_reset_completed`, `refresh_token_reuse`, `logout_all` | Account Owner | `security` | In-App, Realtime, Push, Email | None (always ON) | Yes | Sensitive security notice | Confirmed & Implemented |
| **Doctor Verification** | `submitted`, `resubmitted`, `approved`, `changes_requested`, `rejected` | Doctor (+ Admin alert on submit) | `verification` | In-App, Realtime, Push, Email | None (Doctor) / `adminAlerts` (Admin) | Yes (Doctor) | Operational (reason in email only) | Confirmed & Implemented |
| **AI Nail Scanning** | `scan.submitted`, `scan.completed`, `scan.failed` | Patient | `ai_scan` | In-App, Realtime, Push | `scanResults` | No | **PHI-safe generic copy only** (never diagnosis/score) | Confirmed & Implemented |
| **Appointments** | `created`, `confirmed`, `rescheduled`, `cancelled` | Patient & Doctor | `appointment` | In-App, Realtime, Push, Email | `appointmentReminders` / `consultationRequests` | No | Operational (no clinical notes) | Confirmed & Implemented |
| **Appointment Reminders** | `appointment.reminder` | Patient & Doctor | `appointment` | In-App, Realtime, Push | `appointmentReminders` | No | Operational | **Infrastructure ready; lead time disabled pending approval** |
| **Consultations** | `scheduled`, `declined`, `ready`, `started`, `completed`, `notes_available`, `rating_requested` | Patient & Doctor | `consultation` | In-App, Realtime, Push | `appointmentReminders` / `doctorReplies` | No | **No clinical notes / no video token** | Confirmed & Implemented |
| **Chat** | `chat.message_received` | Other Participant | `chat` | In-App, Realtime, Push (suppressed if online) | `doctorReplies` / `patientMessages` | No | **Never includes message body or image URL** | Confirmed & Implemented |
| **Payments & Refunds** | `confirmed`, `failed`, `reconciliation_required`, `refund_requested`, `refund_completed`, `invoice.created` | Patient (+ Admin on reconciliation/refund) | `payment` | In-App, Realtime, Push, Email | None (always ON) | Yes | Financial (no card/PAN/secrets) | Confirmed & Implemented |
| **Subscriptions** | `activated`, `renewed`, `canceled`, `expired`, `renewal_failed` | Subscriber | `subscription` | In-App, Realtime, Push, Email | `planReminders` | No | Billing | Confirmed & Implemented |
| **Subscription Expiring** | `subscription.expiring` | Subscriber | `subscription` | In-App, Realtime, Push, Email | `planReminders` | No | Billing | **Infrastructure ready; lead days disabled pending approval** |
| **Doctor Settlements** | `earning`, `prepared`, `approved`, `paid`, `failed`, `review_required`, `bank_changed` | Doctor (+ Admin on review/fail) | `settlement` | In-App, Realtime, Push, Email (`bank_changed` mandatory) | `settlementUpdates` | `bank_changed`: Yes | **No IBAN or account number** | Confirmed & Implemented |

## 2. Unresolved Business Policies (Not Invented)

- **Appointment reminder lead time:** `APPOINTMENT_REMINDER_LEAD_MINUTES` defaults to blank (disabled).
- **Subscription expiring reminder lead days:** `SUBSCRIPTION_EXPIRING_LEAD_DAYS` defaults to blank (disabled).
- **Notification retention / permanent deletion:** Not implemented pending `PEND-08` retention policy.
- **Quiet hours & marketing campaigns:** Not implemented; no marketing consent flow invented.
- **Live Firebase FCM delivery:** `PENDING_CONFIGURATION` until a Firebase project and credentials are provisioned.
