# Appointments API

A booking is a `Consultation` between one patient and one doctor. The existing doctor profile and weekly availability endpoints maintain the timezone, clinic address, fees and working hours. Phase 08 supports clinic visits and video appointment records.

All routes use `/api/v1`, a bearer access token and strict DTO validation. The table shows the paths after the prefix.

| Route | Who can call it | Request and response |
| --- | --- | --- |
| GET /doctors/:id/slots | Patient | Required doctor-local `date` and `type=clinic\|video`. Optional display `timezone` and owned `appointmentId` for a move. Returns doctor and display zones, duration, UTC start/end and zoned local start. |
| POST /consultations | Patient | UUID `Idempotency-Key` header, `doctorId`, `type`, `scheduledAt`, optional own `scanId` and `reason`. Returns the appointment, payment metadata and replay flag. New requests return 201 and matching retries return 200. |
| GET /consultations | Patient or doctor | Own or assigned records. Filter by type, status and `timeframe=today\|upcoming\|past`. Page starts at 1, limit defaults to 20 and caps at 100. Returns items, page, limit and total. |
| GET /consultations/:id | Participant | Current status, version, fee and timestamps. The patient can read their visit reason. A linked scan identifier is visible only within the existing scan access policy. |
| POST /consultations/:id/reschedule | Owning patient | Send current integer `version` and `newScheduledAt`. Returns the new time and revision with `additionalFeeEgp="0.00"`. |
| POST /consultations/:id/cancel | Owning patient or assigned doctor | Send current integer `version` and an optional reason of up to 500 characters. Returns cancellation time, revision and cancellation window. |

Upcoming includes future active appointments ordered earliest first. Past includes terminal appointments and appointments whose start has elapsed. Today uses the account calendar day. Other views sort by descending start, with the record UUID breaking ties. Legacy chat records remain readable in participant history.

A missing token returns 401. A role restriction returns 403. Foreign records, foreign scans and ineligible providers return 404. Invalid dates, offsets, input fields and past booking times return 400. A taken or off-grid slot, stale revision, changed idempotency payload or invalid transition returns 409. After a 409, fetch the current details and available slots.

See the [manual workflow](BOOKING_FLOW.md), [state transitions](APPOINTMENT_STATE_MACHINE.md), [database protection](BOOKING_CONCURRENCY.md) and [timezone rules](APPOINTMENT_TIMEZONE_POLICY.md).
