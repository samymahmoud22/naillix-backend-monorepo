# Phase 08 implementation report

**Naillix clinic and video appointment booking**

Validated in the local development and isolated test environments on 12 December 2026. The starting commit was `ef4764980e133671b26bbfc30078188ad49d90b0`.

## Delivered scope

Six HTTP operations cover eligible slots, creation, participant history, detail/status, rescheduling and cancellation. The compiled Swagger document exposes 51 paths and 60 HTTP operations across the application. The module extends the existing Consultation record and reads the doctor's real schedule, configured duration, timezone and fee. Both patient and assigned doctor can see their appointment history. A patient can move a visit at zero additional fee. Participants can cancel a future active visit.

The clinic and video receipt is an unpaid 15-minute hold under ADR-002. It carries the appointment and participant IDs, original decimal EGP fee and payment state. Repeated requests use a patient-scoped UUID. Mutations require the version read by the caller. The move preserves the original price, duration and hold deadline. The journal records each successful change in the same transaction. The existing Phase 07 policy controls access to a linked scan, its report and PDF.

For exact requests, status codes, ownership, local-day behavior and a runnable walkthrough, see the [API contract](APPOINTMENTS_MODULE.md) and [booking walkthrough](BOOKING_FLOW.md). Separate references cover the [state machine](APPOINTMENT_STATE_MACHINE.md), [concurrency](BOOKING_CONCURRENCY.md) and [timezone handling](APPOINTMENT_TIMEZONE_POLICY.md).

## Race and recovery results

| Exercise | Observed or asserted result |
| --- | --- |
| Five patients submit one start time at once | One HTTP 201, four HTTP 409s and one active row. The start disappears from availability. |
| Five direct inserts with different starts inside one 30-minute interval | One committed row. PostgreSQL rejected four overlapping writes with the named GiST exclusion. Adjacent active intervals succeeded. A completed record could overlap. |
| Two identical concurrent clinic submissions | One 201 and one 200, the same consultation and one creation event. A different payload using the key received 409. |
| Two moves based on one revision | One 200, one 409 and one reschedule event. |
| Two existing visits moved to one destination | One 200 and one 409. The losing visit retained its original time and version. |
| Cancellation racing a different patient booking | Cancellation succeeded. The test accepts either valid commit order, retries a conflicting creation after cancellation and checks exactly one active replacement. |
| Explicit rollback after writing appointment and journal | Both records rolled back. A separate occupied-destination test checked the original visit remained valid. |
| Delayed expiry, missed job recovery and competing workers | The hold was canceled and logged once. A delayed expiry attempt against a scheduled record preserved its state. |

## Database and environment

The fifth migration adds a patient/request-key index, digest, version, cancellation reason, expiry recovery index and active-interval exclusion. It retains the original partial unique index. Before deployment, a read-only interval check found zero active overlaps in development and test. Both databases have five finished migrations and both slot constraints. Prisma's live test-schema comparison reported no difference.

A replay of the migration statements against transaction-local legacy fixtures preserved an existing booking with version zero and null request metadata. A fixture with two overlapping active legacy rows caused the exclusion to reject the migration. Rollback preserved both original rows and removed the attempted columns. Development applied the additive migration with `migrate deploy`.

PostgreSQL, Redis, MinIO and Mailpit were healthy. Test runs used a distinct database, Redis logical index and storage bucket. The compiled Nest application returned HTTP 200 for readiness, Swagger UI and its JSON document. The native FastAPI service reported ready with the trained release `border95-70c1decfd5ae`.

## Regression results

| Suite | Previous | Added | Passing |
| --- | ---: | ---: | ---: |
| NestJS unit | 56 | 15 | 71 |
| PostgreSQL, storage and worker integration | 17 | 4 | 21 |
| NestJS E2E | 31 | 12 | 43 |
| FastAPI pytest | 19 | 0 | 19 |
| **Distinct tests** | **123** | **31** | **154** |

Prisma validation and generation, formatting, lint, TypeScript checking and the application build passed. Pytest emitted one dependency deprecation warning for Starlette's test client. The E2E suite exercises authentication, doctor verification, private uploads, scan processing, report/PDF authorization and appointment workflows.

The final consecutive E2E runs passed **43/43 in 65.135 seconds** against the controlled inference endpoint and **43/43 in 65.581 seconds** with the scan suite pointed at the real native FastAPI service. The table counts these cases once. The requested Phase 08 clinic/video scope is complete.

During regression, the directory and doctor verification lifecycle tests each exceeded their original five-second per-test limit once. Both performed several independent registration, Mailpit OTP and login workflows inside the timed scenario. Those real fixture workflows now run in setup hooks. The original HTTP checks, lifecycle assertions and timeouts are preserved.

## Outstanding decisions

- PEND-06 covers late-cancellation fees, refund eligibility and approval. Phase 11 owns checkout and verified payment confirmation. Phase 09 owns consultation acceptance and video sessions. Phase 14 owns notification delivery and reminder scheduling.
- Doctor eligibility loss blocks new visits and moves. Reassignment, handling of existing paid visits, availability exceptions and additional rescheduling limits need product decisions.
- Existing open work includes live Google/Apple OAuth configuration and account deletion reauthentication, production malware scanning, AI clinical validation and confidence/image-quality policies, report monetization, medical retention and model-enabled FastAPI container validation. The real-model regression used the native runtime.

## Change inventory

- `.env.example`
- `README.md`
- `apps/api/package.json`
- `apps/api/prisma/migrations/20261212095000_appointment_intervals/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/config/env.validation.ts`
- `apps/api/src/common/filters/global-http-exception.filter.ts`
- `apps/api/src/common/guards/active-subscription.guard.ts`
- `apps/api/src/common/logger/logger.module.ts`
- `apps/api/src/common/policies/subscription-period.ts`
- `apps/api/src/modules/appointments/appointments.controller.ts`
- `apps/api/src/modules/appointments/appointments.dto.ts`
- `apps/api/src/modules/appointments/appointments.module.ts`
- `apps/api/src/modules/appointments/appointments.service.ts`
- `apps/api/src/modules/appointments/booking-calendar.ts`
- `apps/api/src/modules/appointments/booking-events.ts`
- `apps/api/src/modules/appointments/booking-expiry.ts`
- `apps/api/src/modules/appointments/booking-policy.ts`
- `apps/api/src/modules/appointments/schedule.spec.ts`
- `apps/api/src/modules/appointments/schedule.ts`
- `apps/api/src/modules/doctors/doctors.service.ts`
- `apps/api/src/modules/scans/scan-access.ts`
- `apps/api/src/modules/scans/scans.module.ts`
- `apps/api/test/appointments.e2e-spec.ts`
- `apps/api/test/appointments.int-spec.ts`
- `apps/api/test/patients-doctors.e2e-spec.ts`
- `apps/api/test/verification.e2e-spec.ts`
- `docker-compose.yml`
- `docs/API_ENDPOINTS.md`
- `docs/APPOINTMENTS_MODULE.md`
- `docs/APPOINTMENT_STATE_MACHINE.md`
- `docs/APPOINTMENT_TIMEZONE_POLICY.md`
- `docs/BOOKING_CONCURRENCY.md`
- `docs/BOOKING_FLOW.md`
- `docs/DATABASE_ERD.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/ENVIRONMENT_VARIABLES.md`
- `docs/IMPLEMENTATION_TASKS.md`
- `docs/MISSING_REQUIREMENTS.md`
- `docs/PHASE_08_REPORT.md`
- `docs/REQUIREMENTS_TRACEABILITY.md`
- `docs/SECURITY_REQUIREMENTS.md`
- `package-lock.json`
