# Phase 09 implementation report

**Naillix consultations and secure video infrastructure**

Local validation date: 12 December 2026. Starting commit: `bb6f76db2f0b48ef31dd86217a2920697ae27121`.

## Scope and evidence

The existing Consultation now supports paid request acceptance/decline, clinical start and completion, final patient-visible notes, ratings, and private video admission. Existing list, detail and history routes retain their participant scoping. UTC start/completion timestamps distinguish clinical work from provider-observed attendance. A patient can see a declined visit's recorded reason. Clinic care works without a configured media provider.

Nine visit operations and two service callbacks are documented in Swagger. The [API contract](CONSULTATIONS_MODULE.md) gives methods, roles, bodies, outcomes and manual checks. The [state diagram](CONSULTATION_STATE_MACHINE.md) shows exactly which component owns each transition.

The clinical transaction rechecks verified Pro eligibility, current state, participant identity and the trusted payment ledger. A synthetic successful payment verified after checkout expiry failed authorization. The Phase 11 contract requires the original payer, entity, decimal fee, provider transaction ID and an authoritative verification timestamp. Client status or amount fields cannot supply that evidence. Existing payment records receive no inferred verification timestamp. The default checkout hold remains the 15 minutes from ADR-002 and is configurable per new booking.

## Observed clinical and media behavior

| Exercise | Result |
| --- | --- |
| Concurrent acceptance and decline | One 200 and one 409. The final record reflected the winning decision. |
| Concurrent final notes | One 200 and one 409. One note, one completion event and patient-visible audited retrieval. |
| Ratings on two visits plus a duplicate | Two 200 responses and one 409. The 3-star and 5-star submissions produced a doctor average of 4. |
| Two admissions using the same bearer | One 204 and one 401. Expired credentials and mismatched room instances were denied. |
| Signed webhook retries and out-of-order attendance | Duplicate delivery created one journal row. Unknown room instances and unrelated participant roles were ignored. Event occurrence time determines attendance ordering. |
| Real two-party media | Two synthetic participants joined through the protected signaling gateway. Both decoded the other participant's non-silent audio and 160×120 video. The API received a signed join event for each role. |
| Missing/unresponsive provider | Clinical API and clinic workflows remained available. Video returned 503. A test used a stalled local room-control server to exercise the actual SDK timeout. |

LiveKit 1.14.0, its Node server SDK 2.20.2, an nginx admission gateway and two Python RTC clients were used locally. The run needed neither a recording service nor real images, audio or patient records. The [provider comparison and two-client walkthrough](VIDEO_PROVIDER_INTEGRATION.md) links the official sources. [Video security](VIDEO_CALL_SECURITY.md) documents the private SFU topology, token TTL, expiry worker, replay protection and recovery behavior.

## Clinical review status

Eligible assigned doctors can read a patient's explicitly attached scan and full report, and download the PDF, for a paid incoming, scheduled or completed visit. Unrelated scans and unpaid bookings are excluded. The existing independent review relationship and patient entitlements continue to apply. The original inference output is immutable in this workflow. Final clinical observations are stored separately in ConsultationNote. Standalone review assignment, review submissions and photo-retake messaging remain open under TASK-07.2. See the [scan policy](DOCTOR_SCAN_REVIEW.md) and [clinical note policy](CLINICAL_NOTES_SECURITY.md).

## Database and environment

Migration `20261212110000_consultation_lifecycle` adds nullable lifecycle/room fields and payment verification time, a unique active room name, an indexed termination deadline and a short-lived admission table keyed by credential digest. The admission foreign key cascades with its consultation. The previous five migrations, appointment interval exclusion, note primary key and unique consultation rating remain in place.

Read-only preflight found zero duplicate legacy room names in both databases. The additive migration deployed to development and the isolated test database. A temporary-table compatibility replay preserved a completed legacy consultation and a successful legacy payment with new fields null. The test database matched the Prisma schema. Integration tests verified admission digest uniqueness, the consultation foreign key and the payment evidence checks.

PostgreSQL, Redis, MinIO and Mailpit passed connectivity checks. Test fixtures used `naillix_test`, a separate Redis index and a separate storage bucket. FastAPI reported ready using the native trained model `border95-70c1decfd5ae`.

Compiled API startup, Swagger UI and OpenAPI JSON returned HTTP 200. The document contains 60 distinct paths and 71 operations, including nine consultation operations and two provider callbacks. Readiness reported PostgreSQL, Redis and private storage up and the AI service ready. Prisma validation/generation, formatting, lint, type checking and build passed.

## Test results

| Suite | Phase 08 | Added in Phase 09 | Current |
| --- | ---: | ---: | ---: |
| NestJS unit | 71 | 11 | 82 |
| PostgreSQL, storage and worker integration | 21 | 2 | 23 |
| NestJS E2E | 43 | 8 | 51 |
| FastAPI pytest | 19 | 0 | 19 |
| **Distinct automated cases** | **154** | **21** | **175** |

The two-client provider acceptance run is additional to these 175 cases. The two existing clinical-access fixtures now create explicit synthetic verified payments, and assert denial until evidence exists. An appointment test checks the configured hold deadline. The original report/PDF and appointment authorization assertions remain in place.

The final two full E2E runs passed 51/51 consecutively. The first completed in 65.899 seconds with the controlled inference service. The second completed in 59.284 seconds against the native trained FastAPI service. Pytest passed with one upstream Starlette test-client deprecation warning. The real-provider harness separately verified that the consumed credential was rejected and that the room terminated after clinical completion.

## Outstanding decisions

Production vendor/hosting approval, TLS and TURN deployment, data handling terms and physical Flutter device validation remain open. New admissions use the booked end as the local development cutoff. Overtime, no-show classification, amendment of final notes and moderation of ratings await approved policy. Booking expiry, late payment reconciliation and refunds remain Phase 11 concerns. Phase 14 owns notification delivery. Previous pending OAuth configuration and deletion reauthentication, malware scanning, AI clinical validation and quality/confidence policy, report monetization, retention and model-enabled FastAPI container validation are tracked separately.

## Change inventory

- `.env.example`
- `README.md`
- `apps/api/package.json`
- `apps/api/prisma/migrations/20261212110000_consultation_lifecycle/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/app.setup.ts`
- `apps/api/src/common/config/env.validation.ts`
- `apps/api/src/common/filters/global-http-exception.filter.ts`
- `apps/api/src/common/logger/logger.module.ts`
- `apps/api/src/modules/appointments/appointments.controller.ts`
- `apps/api/src/modules/appointments/appointments.dto.ts`
- `apps/api/src/modules/appointments/appointments.service.ts`
- `apps/api/src/modules/appointments/booking-policy.ts`
- `apps/api/src/modules/consultations/consultation-policy.spec.ts`
- `apps/api/src/modules/consultations/consultation-policy.ts`
- `apps/api/src/modules/consultations/consultation.dto.ts`
- `apps/api/src/modules/consultations/consultations.controller.ts`
- `apps/api/src/modules/consultations/consultations.module.ts`
- `apps/api/src/modules/consultations/consultations.service.ts`
- `apps/api/src/modules/consultations/video-provider.spec.ts`
- `apps/api/src/modules/consultations/video-provider.ts`
- `apps/api/src/modules/consultations/video.service.ts`
- `apps/api/src/modules/scans/scan-access.ts`
- `apps/api/test/appointments.e2e-spec.ts`
- `apps/api/test/consultation-fixtures.ts`
- `apps/api/test/consultations.e2e-spec.ts`
- `apps/api/test/consultations.int-spec.ts`
- `apps/api/test/scans.e2e-spec.ts`
- `docker-compose.video.yml`
- `docker-compose.yml`
- `docs/API_ENDPOINTS.md`
- `docs/BOOKING_FLOW.md`
- `docs/CLINICAL_NOTES_SECURITY.md`
- `docs/CONSULTATIONS_MODULE.md`
- `docs/CONSULTATION_STATE_MACHINE.md`
- `docs/DATABASE_ERD.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/DOCTOR_SCAN_REVIEW.md`
- `docs/ENVIRONMENT_VARIABLES.md`
- `docs/EXTERNAL_SERVICES.md`
- `docs/IMPLEMENTATION_TASKS.md`
- `docs/MISSING_REQUIREMENTS.md`
- `docs/PHASE_09_REPORT.md`
- `docs/RBAC_PERMISSIONS_MATRIX.md`
- `docs/REQUIREMENTS_TRACEABILITY.md`
- `docs/SECURITY_REQUIREMENTS.md`
- `docs/VIDEO_CALL_SECURITY.md`
- `docs/VIDEO_PROVIDER_INTEGRATION.md`
- `infra/video/gateway.conf.template`
- `package-lock.json`
- `scripts/verify-consultation-media.cjs`
- `scripts/verify-consultation-media.py`
