# Notification Preferences & Mandatory Routing Rules

Notification preferences are stored in `notification_preferences` (one row per user, created in Phase 04 and extended with channel toggles in Phase 14) and managed via `GET/PUT /api/v1/users/me/notification-preferences`.

## 1. Configurable User Preferences

| Field | Scope | Default | Controls |
|---|---|---|---|
| `emailEnabled` | Channel | `true` | Optional email notifications |
| `pushEnabled` | Channel | `true` | Optional push notifications |
| `inAppEnabled` | Channel | `true` | Optional in-app & realtime notifications |
| `appointmentReminders` | Patient / Doctor | `true` | Appointment & consultation updates/reminders |
| `doctorReplies` | Patient | `true` | Doctor chat messages & clinical notes availability |
| `scanResults` | Patient | `true` | AI scan submitted/completed/failed updates |
| `planReminders` | Patient / Doctor | `true` | Subscription lifecycle updates/reminders |
| `consultationRequests` | Doctor | `true` | Incoming consultation requests & schedule changes |
| `patientMessages` | Doctor | `true` | Incoming patient chat messages |
| `settlementUpdates` | Doctor | `true` | Earnings accruals & settlement status updates |
| `adminAlerts` | Admin (JSONB) | `{}` (enabled by default) | Admin queue alerts (new doctor applications, refund requests, payment/settlement reviews) |

## 2. Mandatory Alerts (Cannot Be Disabled)

`securityAndPaymentAlerts` is always returned as `true` and cannot be turned off via API requests. `NotificationRoutingService.isMandatory()` enforces delivery regardless of optional preference toggles for:
- **Security:** `security.password_changed`, `security.password_reset_completed`, `security.refresh_token_reuse`, `security.logout_all`, `settlement.bank_changed`.
- **Payments & Refunds:** `payment.confirmed`, `payment.failed`, `payment.reconciliation_required`, `payment.refund_requested`, `payment.refund_completed`, `invoice.created`.
- **Doctor Verification:** `verification.submitted`, `verification.resubmitted`, `verification.approved`, `verification.changes_requested`, `verification.rejected`.

## 3. Account Status Enforcement

- **Deleted accounts (`deletedAt !== null` or `status = 'deleted'`):** All notifications blocked (`skipReason: 'recipient_deleted'`).
- **Suspended accounts (`status = 'suspended'`):** Optional operational notifications blocked (`skipReason: 'recipient_suspended'`); only mandatory security/account notices may dispatch.
- **Online chat suppression:** When `CHAT_SUPPRESS_PUSH_WHEN_ONLINE=true`, `chat.message_received` skips redundant push delivery if the recipient currently has an active connected `/notifications` socket, while still persisting in-app and emitting realtime events.
