# Book, move and cancel a visit

## Manual walkthrough with synthetic accounts

1. Start the local dependencies, deploy migrations with `npm run prisma:migrate:deploy`, start the API with `npm run start:dev`, and open `/api/docs`. Use an active synthetic patient token and an eligible synthetic doctor with weekly working hours. The doctor must have verified email, verified credentials and a current Pro entitlement. Clinic bookings also require a clinic address.
2. Authorize Swagger as the patient. Use `GET /api/v1/doctors/:id/slots` with a future working date and `type=clinic`. Copy a returned `scheduledAt`. The doctor can update the weekly schedule through the existing `PUT /doctors/me/availability` route.
3. Send `POST /api/v1/consultations` with a fresh UUID in `Idempotency-Key`. Supply the doctor UUID, returned timestamp and type as shown below. To link a scan, supply an additional `scanId` owned by the patient.

```json
{
  "doctorId": "<synthetic-doctor-uuid>",
  "type": "clinic",
  "scheduledAt": "<returned UTC timestamp>"
}
```

4. Check the 201 response for `pending_payment`, the configured checkout hold (15 minutes by default), version 0, and the doctor's stored clinic fee as an EGP decimal string. Repeat the identical request and key to retrieve the same ID with 200. Another patient attempting the held slot receives 409.
5. Read `GET /consultations/:id` and `GET /consultations?timeframe=upcoming` under the same prefix. Repeat the detail request with a different patient token to verify 404. The assigned doctor can see the appointment. Scan details and PDF downloads use the existing guarded scan endpoints.
6. Look up slots with the new date and the owned `appointmentId`. Post `{"version":0,"newScheduledAt":"<new slot>"}` to `/:id/reschedule` under consultations. Check version 1, the original price and the separate zero additional fee. Check the original start in appointment details.
7. Post `{"version":1,"reason":"Synthetic cancellation"}` to `/:id/cancel`. Check status `canceled`, the cancellation time, and the freed slot. A duplicate or stale operation returns 409. Repeat with type `video` to verify the separate doctor fee.

## Integration contracts

The booking receipt carries appointment, patient and doctor identifiers, currency, the server price and pending payment state. Phase 11 owns checkout, verified payment callbacks and refunds. A late cancellation is recorded as `policy_pending` until the business approves the financial outcome.

The audit journal records `appointment.created`, `appointment.rescheduled` and `appointment.cancelled` in the same SQL transaction as the change. A system expiry uses a null actor and `hold_expired`. A future delivery worker can deduplicate by journal row UUID. The event vocabulary reserves `appointment.confirmed` for authorized confirmation and `appointment.reminder` for the future reminder scheduler. Phase 14 owns delivery, scheduling and delivery deduplication.
