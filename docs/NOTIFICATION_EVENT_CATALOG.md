# Notification Event Catalog — Naillix

All 47 bilingual (`en` and `ar`, with automatic `en` fallback) notification templates implemented in `NotificationTemplateService` (`apps/api/src/modules/notifications/notification-template.service.ts`).

| Domain | Template Key | Source Event (`audit_logs` / `chat_events` / scheduler) | Category | Deep Link |
|---|---|---|---|---|
| Security | `security.password_changed` | `auth.password_changed` | `security` | `naillix://security` |
| Security | `security.password_reset_completed` | `auth.password_reset_completed` | `security` | `naillix://security` |
| Security | `security.refresh_token_reuse` | `auth.refresh_token_reuse_detected` | `security` | `naillix://security` |
| Security | `security.logout_all` | `auth.logout_all` | `security` | `naillix://security` |
| Verification | `verification.submitted` | `doctors.verification_submitted` | `verification` | `naillix://verification` |
| Verification | `verification.resubmitted` | `doctors.verification_resubmitted` | `verification` | `naillix://verification` |
| Verification | `verification.approved` | `admin.doctor_verification_approved` | `verification` | `naillix://verification` |
| Verification | `verification.changes_requested` | `admin.doctor_verification_changes_requested` | `verification` | `naillix://verification` |
| Verification | `verification.rejected` | `admin.doctor_verification_rejected` | `verification` | `naillix://verification` |
| Admin | `admin.new_doctor_application` | `doctors.verification_submitted` / `resubmitted` | `admin` | `naillix://admin/doctors/:id` |
| Admin | `admin.payment_reconciliation_required` | `payment.reconciliation_required` | `admin` | `naillix://admin/payments` |
| Admin | `admin.refund_requested` | `payment.refund_requested` | `admin` | `naillix://admin/payments` |
| Admin | `admin.settlement_review_required` | `finance.review_required` | `admin` | `naillix://admin/settlements` |
| Admin | `admin.settlement_failed` | `finance.failed` | `admin` | `naillix://admin/settlements` |
| AI Scan | `scan.submitted` | `scan.submit` | `ai_scan` | `naillix://scans/:id` |
| AI Scan | `scan.completed` | `scan.completed` | `ai_scan` | `naillix://scans/:id` |
| AI Scan | `scan.failed` | `scan.failed` | `ai_scan` | `naillix://scans/:id` |
| Appointments | `appointment.created` | `appointment.created` | `appointment` | `naillix://appointments/:id` |
| Appointments | `appointment.confirmed` | `appointment.confirmed` | `appointment` | `naillix://appointments/:id` |
| Appointments | `appointment.rescheduled` | `appointment.rescheduled` | `appointment` | `naillix://appointments/:id` |
| Appointments | `appointment.cancelled` | `appointment.cancelled` | `appointment` | `naillix://appointments/:id` |
| Appointments | `appointment.reminder` | BullMQ `notifications-reminders` (when enabled) | `appointment` | `naillix://appointments/:id` |
| Consultations | `consultation.scheduled` | `consultation.scheduled` | `consultation` | `naillix://consultations/:id` |
| Consultations | `consultation.declined` | `consultation.declined` | `consultation` | `naillix://consultations/:id` |
| Consultations | `consultation.ready` | `consultation.ready` | `consultation` | `naillix://consultations/:id` |
| Consultations | `consultation.started` | `consultation.started` | `consultation` | `naillix://consultations/:id` |
| Consultations | `consultation.completed` | `consultation.completed` | `consultation` | `naillix://consultations/:id` |
| Consultations | `consultation.notes_available` | `consultation.notes_available` | `consultation` | `naillix://consultations/:id` |
| Consultations | `consultation.rating_requested` | `consultation.rating_requested` | `consultation` | `naillix://consultations/:id/rate` |
| Chat | `chat.message_received` | `chat_events` (`kind = 'created'`) | `chat` | `naillix://conversations/:id` |
| Payments | `payment.confirmed` | `payment.confirmed` | `payment` | `naillix://payments/:id` |
| Payments | `payment.failed` | `payment.failed` | `payment` | `naillix://payments/:id` |
| Payments | `payment.reconciliation_required` | `payment.reconciliation_required` | `payment` | `naillix://payments/:id` |
| Payments | `payment.refund_requested` | `payment.refund_requested` | `payment` | `naillix://payments/:id` |
| Payments | `payment.refund_completed` | `payment.refunded` | `payment` | `naillix://payments/:id` |
| Payments | `invoice.created` | `invoice.created` | `payment` | `naillix://billing/invoices/:id` |
| Subscriptions | `subscription.activated` | `subscription.activated` | `subscription` | `naillix://subscription` |
| Subscriptions | `subscription.renewed` | `subscription.renewed` | `subscription` | `naillix://subscription` |
| Subscriptions | `subscription.canceled` | `subscription.canceled` | `subscription` | `naillix://subscription` |
| Subscriptions | `subscription.expired` | `subscription.expired` | `subscription` | `naillix://subscription` |
| Subscriptions | `subscription.expiring` | `subscription.expiring` (when enabled) | `subscription` | `naillix://subscription` |
| Subscriptions | `subscription.renewal_failed` | `subscription.renewal_failed` | `subscription` | `naillix://subscription` |
| Settlements | `settlement.earning_recorded` | `finance.earning` | `settlement` | `naillix://doctor/earnings` |
| Settlements | `settlement.prepared` | `finance.prepared` | `settlement` | `naillix://doctor/settlements/:id` |
| Settlements | `settlement.approved` | `finance.approved` | `settlement` | `naillix://doctor/settlements/:id` |
| Settlements | `settlement.paid` | `finance.paid` | `settlement` | `naillix://doctor/settlements/:id` |
| Settlements | `settlement.failed` | `finance.failed` | `settlement` | `naillix://doctor/settlements/:id` |
| Settlements | `settlement.bank_changed` | `finance.bank_changed` | `settlement` | `naillix://doctor/bank` |

Every template enforces `DISALLOWED_PARAM_KEYS` validation so sensitive medical, financial, or secret fields cannot be injected.
