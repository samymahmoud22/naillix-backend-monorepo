# Consultation care

Phase 09 extends the existing Consultation record. Bookings still use the Phase 08 list, detail and status routes. The detail now includes nullable UTC `startedAt` and `completedAt`. History retains its existing actor scope, filters and pagination. The assigned doctor can read an explicitly linked scan through the audited scan API when payment and clinical access requirements hold.

## HTTP contract

All visit paths below follow `/api/v1/consultations/:id`. POST commands return 200. The global JWT, role, verified-doctor and Pro guards run before clinical commands. The service rechecks the assigned provider inside the transaction.

| Action | Caller | Body and result |
| --- | --- | --- |
| POST /accept | Assigned verified Pro doctor | Empty body. A paid pending request becomes scheduled. |
| POST /decline | Assigned verified Pro doctor | Nonblank `reason`, up to 1000 characters. Records decline and releases the interval. Phase 11 owns the refund decision. |
| POST /start | Assigned verified Pro doctor | Empty body. Records the first clinical start during the booked interval for a scheduled clinic/video visit. |
| POST /notes | Assigned verified Pro doctor | `impression`, `followUpInterval`, `notesForPatient`. Finalizes notes and completes a started scheduled visit atomically. |
| GET /notes | Patient or assigned eligible doctor | Final patient-visible fields and creation time. Each successful read creates an audit event. |
| POST /rating | Owning patient | Integer `rating` from 1 through 5 and optional `comment`. One submission per completed paid visit. Server recalculates doctor count and mean. |
| GET /rating | Participant | Stars, comment and creation time when available. |
| POST /video-token | Participant | Empty body. Returns the public signaling gateway URL, a single-use bearer credential and expiry. Response carries Cache-Control no-store. |
| GET /attendance | Participant | Signed provider join/leave observations, ordered by occurrence time. Clinic start/completion timestamps are available in visit detail. |

Authenticated foreign participants receive 404. Disallowed roles and missing payment proof receive 403. Stale or repeated clinical transitions, occupied booking intervals and closed join windows return 409. Unsupported input fields or invalid enums return 400. Unconfigured or unavailable video service returns 503. Clinic care runs independently of video configuration.

## Manual verification with synthetic data

1. Use an isolated test database, Redis index and test bucket. Start the local dependencies and run the sixth migration. The consultation E2E suite creates synthetic patients, doctors, subscriptions and verified ledger entries through its private fixture.
2. Run `npm run test:e2e -w @naillix/api -- consultations.e2e-spec` for clinic completion, two concurrent decisions, ownership, immutable notes, ratings and video/webhook controls.
3. In Swagger, use an authorized synthetic fixture. Accept the pending visit as its doctor, start it during the booked interval and submit the three fields to /notes. Read the notes as the owning patient, submit a rating, then retry the rating to see 409. Interactive booking starts unpaid. The API has no test-payment promotion route.
4. Follow the [real media walkthrough](VIDEO_PROVIDER_INTEGRATION.md) to exercise separate patient and doctor connections. See the [state machine](CONSULTATION_STATE_MACHINE.md), [clinical note policy](CLINICAL_NOTES_SECURITY.md) and [scan review scope](DOCTOR_SCAN_REVIEW.md).
