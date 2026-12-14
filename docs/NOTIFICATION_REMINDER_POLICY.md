# Notification Reminder Policy — Naillix

> **Policy Status:** Both appointment reminders and subscription expiry reminders are **disabled by default** until product owners approve the exact timing windows. No unconfirmed reminder timings are hardcoded.

## 1. Appointment Reminders (`APPOINTMENT_REMINDER_LEAD_MINUTES`)

- **Default:** Blank (disabled). `scheduleAppointmentReminder()` returns `{ scheduled: false, reason: 'reminder_policy_disabled' }`.
- **When Enabled:** Setting `APPOINTMENT_REMINDER_LEAD_MINUTES` (integer `1..10080`) schedules a delayed BullMQ job (`reminder_appt_<consultationId>`) whenever an appointment is confirmed, scheduled, or rescheduled.
- **Stale Reminder Prevention:**
  - Rescheduling cancels the previous job and enqueues a new job carrying the updated `bookingVersion` and `scheduledAtIso`.
  - Cancelling or declining an appointment removes the pending BullMQ job immediately (`cancelAppointmentReminder()`).
  - At execution time, `executeAppointmentReminder()` re-reads the `consultations` row from PostgreSQL and aborts if the appointment is no longer `scheduled`/`pending`, if `bookingVersion` changed, or if `scheduledAt` changed.

## 2. Subscription Expiring Reminders (`SUBSCRIPTION_EXPIRING_LEAD_DAYS`)

- **Default:** Blank (disabled).
- **When Enabled:** Setting `SUBSCRIPTION_EXPIRING_LEAD_DAYS` (integer `1..30`) allows emitting `subscription.expiring` notifications prior to `currentPeriodEnd` for active subscriptions (deduplicated per subscription period).

## 3. Pending Product Decisions

1. Approved appointment reminder lead time(s) (e.g., 15 minutes vs. 24 hours + 15 minutes).
2. Approved subscription expiring reminder lead days (e.g., 3 days or 7 days before `current_period_end`).
3. Quiet-hour windows, if any, for non-mandatory notifications.
4. Retention period for historical notifications (`PEND-08`).
