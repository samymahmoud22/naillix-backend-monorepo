# Phase 12 — Subscriptions and entitlements

Core implemented and tested locally. External Paymob acceptance remains `PENDING_CONFIGURATION`. No real charges or new merchant credentials were used. The Phase 11 starting point was `ea1b036ee6a27a5357a147ad63eaff0ef99f19dc`. This change stops at TASK-12.1.

## What changed

The [ten new HTTP operations](SUBSCRIPTIONS_MODULE.md) cover the public catalog, personal membership and history, purchase, manual renewal, cancellation, payment-method selection and two administrator operations. The [Flutter guide](SUBSCRIPTION_FLUTTER_INTEGRATION.md) describes retry keys, checkout and safe status refresh. This release includes no client changes.

The [plan matrix](SUBSCRIPTION_PLANS_MATRIX.md) separates the design candidates from authorized sales. The seeded monthly and yearly Plus prices are EGP 199 and 1,790. Pro prices are EGP 599 and 5,390. All four and the EGP 149 individual report are unconfirmed. The API refuses disabled, incompatible or unconfirmed purchases. Only test fixtures use confirmed synthetic prices. The administrator can suspend sales or propose a price. A change clears confirmation and records an audit event. The ledger supports EGP and rejects other currencies.

[EntitlementService](ENTITLEMENT_ARCHITECTURE.md) supplies the shared eligibility checks. Free patients can browse eligible doctors, request appointments and preview their own scans. Plus can grant full reports and PDFs for eligible owned scans under the existing default policy, controlled by PLUS_REPORT_ACCESS. A per-scan unlock survives loss of Plus. Pro requires an active, verified doctor for restricted practice. An unverified doctor can select a role-compatible plan but payment cannot verify them. Ownership, clinical relationships, appointment payment, time windows and medical safeguards still apply. See the [permissions matrix](ENTITLEMENT_PERMISSIONS_MATRIX.md) and [security controls](SUBSCRIPTION_SECURITY.md).

## Lifecycle and billing

- The [payment flow](SUBSCRIPTION_PAYMENT_FLOW.md) reuses PaymentsModule, signed callbacks, authenticated inquiry, receipts, refund tracking and administrative investigation. A frontend redirect grants no access. The default checkout validity is 1,800 seconds and is configurable. Late, contradictory and ineligible captures require review.
- The [state diagram](SUBSCRIPTION_STATE_MACHINE.md) distinguishes a pending order from a paid period. Successful activation, ledger, receipt and events commit together. Account and payment locks, request keys and uniqueness constraints serialize competing operations. Replaying a callback creates no additional benefit.
- [Manual same-plan renewal](SUBSCRIPTION_RENEWAL_POLICY.md) creates a separate immutable price snapshot. One early prepaid period can start at the previous end. A later renewal starts at confirmation. UTC calendar increments clamp to the last valid day. A saved method is an owned reference only.
- [Cancellation](SUBSCRIPTION_CANCELLATION_POLICY.md) records the selected period, timestamp and optional reason. Access stops exactly at the exclusive end, including when a worker is delayed. Cancellation never triggers a refund. A verified partial or full refund updates the original payment and opens a review without automatically revoking access.
- BullMQ processes overdue rows at startup and daily. Reconciliation runs at startup and every five minutes. It looks for missing confirmations and inconsistent capture or period evidence. The transactional audit journal records lifecycle events. Expiring reminders await approved timing and delivery work.

## Persistence and compatibility

The additive migration `20261214120000_subscription_periods` preserves existing records and adds a plan and interval snapshot, renewal source, checkout deadline, cancellation reason and unique payment-to-period relationship. It permits one open subscription checkout per account and one applied renewal per source. No reset or retrospective financial backfill was used. Legacy unlinked periods retain their previous eligibility until expiry and show null payment details. They need an authorized provenance review before production. Re-seeding preserves edited plans and avoids creating replacement demo periods after cancellation or expiry. See [schema](DATABASE_SCHEMA.md) and [relationships](DATABASE_ERD.md).

## Verification

| Suite | Phase 11 | Phase 12 | Added |
|---|---:|---:|---:|
| NestJS unit | 107 | 115 | 8 |
| Integration | 47 | 64 | 17 |
| NestJS E2E | 62 | 66 | 4 |
| FastAPI pytest | 19 | 19 | 0 |
| **Distinct passing tests** | **235** | **264** | **29** |

Both consecutive E2E runs passed 66 tests with the local trained model. Repeated cases count once in the total. Tests cover authentication, doctor verification, scans, private PDFs, competing bookings, care and messaging, payments, refunds, signed synthetic subscription callbacks, rollback, replay, ownership, cancellation, renewal, exact expiry and worker restart. An initial test advanced a shared synthetic period in the isolated test database. The fixture was restored and simulated future expiry is now scoped to the test owner.

Prisma validation, client generation and migration status checks passed. Development and isolated test databases have ten applied migrations. PostgreSQL, Redis, MinIO and Mailpit reported healthy. FastAPI reported ready. Nest readiness and Swagger JSON returned HTTP 200. Swagger exposes 91 paths and 104 operations, up from 81 and 94. Formatting, lint, TypeScript and build checks passed.

The two-process Socket.IO check verified authorized chat, replay deduplication, missed-message recovery and exclusion after access loss. The two-party LiveKit check decoded audio and video at both ends and verified attendance and termination. Local LiveKit logs included a signaling fallback and codec warnings. Pytest reported one Starlette TestClient deprecation warning.

The full npm audit reported 21 moderate findings in development tooling and no high or critical findings. The production-only audit reported zero. The full audit exits nonzero with those findings. Dependency versions and lockfile are unchanged. [Dependency background](DEPENDENCY_SECURITY_AUDIT.md).

## Reproduction and manual checks

1. Use the existing local service setup, separate test database, Redis index and test storage bucket. Run `npm run prisma:validate`, `npm run prisma:generate` and the deployment workflow against the intended database. Check migration status without resetting data.
2. Start the API. Check `/api/v1/health/ready` and `/api/docs-json`. Request `GET /api/v1/plans?role=patient`. Expect Free and two Plus variants. Check the doctor filter for both Pro variants. A seeded paid plan with a valid member JWT, method and fresh UUID should return 409 on checkout.
3. For a completed test purchase, use the deterministic provider in `apps/api/test/subscriptions.e2e-spec.ts` through `npm run test:e2e --workspace=@naillix/api -- subscriptions`. Inspect membership before and after the signed callback. Verify one receipt, denial for an unrelated JWT, cancellation and retained paid time. Keep real catalog confirmations untouched.
4. Run `npm run test:int --workspace=@naillix/api -- subscriptions` to exercise simulated dates, restart, simultaneous requests, refund and recovery. Inspect the payment review log for synthetic late captures. For an actual case follow the [investigation procedure](SUBSCRIPTION_PAYMENT_FLOW.md).
5. Run format, lint, typecheck, build, unit and integration scripts. Point SCAN_TEST_AI_URL at the ready local FastAPI service, run the entire E2E suite twice, then run pytest against apps/ai-service/tests. Use the built API with the existing verify-chat-processes.cjs and verify-consultation-media.cjs scripts. Set MEDIA_TEST_PYTHON to the local LiveKit testing interpreter.
6. Merchant acceptance has a separate [sandbox checklist](PAYMOB_SANDBOX_SETUP.md). The local test provider cannot establish Paymob network acceptance.

## Remaining decisions

Commercial prices, single-report sales versus Plus, free scan limits, cancellation exceptions, existing care after loss of Pro, reminder timing, refunds and entitlement revocation, plan changes, credits and proration remain open. Recurring charges require product approval, customer consent and verified merchant support. No automatic renewal, compensation, doctor commission, payout, FCM delivery or dashboard was added. New token enrollment and tax invoices remain pending. TASK-07.2, clinical model validation and earlier unresolved items retain their existing status. See [requirements gaps](MISSING_REQUIREMENTS.md) and [task tracker](IMPLEMENTATION_TASKS.md).

## Created files

- `apps/api/prisma/migrations/20261214120000_subscription_periods/migration.sql`
- `apps/api/src/modules/subscriptions/entitlement.service.ts`
- `apps/api/src/modules/subscriptions/lifecycle.service.ts`
- `apps/api/src/modules/subscriptions/plans.service.ts`
- `apps/api/src/modules/subscriptions/subscription-billing.ts`
- `apps/api/src/modules/subscriptions/subscription-checkout.service.ts`
- `apps/api/src/modules/subscriptions/subscription-events.ts`
- `apps/api/src/modules/subscriptions/subscription-policy.spec.ts`
- `apps/api/src/modules/subscriptions/subscription-policy.ts`
- `apps/api/src/modules/subscriptions/subscription-recovery.ts`
- `apps/api/src/modules/subscriptions/subscription.dto.ts`
- `apps/api/src/modules/subscriptions/subscriptions.controller.ts`
- `apps/api/src/modules/subscriptions/subscriptions.module.ts`
- `apps/api/test/subscription-fixture.ts`
- `apps/api/test/subscriptions.e2e-spec.ts`
- `apps/api/test/subscriptions.int-spec.ts`
- `docs/ENTITLEMENT_ARCHITECTURE.md`
- `docs/ENTITLEMENT_PERMISSIONS_MATRIX.md`
- `docs/PHASE_12_REPORT.md`
- `docs/SUBSCRIPTIONS_MODULE.md`
- `docs/SUBSCRIPTION_CANCELLATION_POLICY.md`
- `docs/SUBSCRIPTION_FLUTTER_INTEGRATION.md`
- `docs/SUBSCRIPTION_PAYMENT_FLOW.md`
- `docs/SUBSCRIPTION_PLANS_MATRIX.md`
- `docs/SUBSCRIPTION_RENEWAL_POLICY.md`
- `docs/SUBSCRIPTION_SECURITY.md`
- `docs/SUBSCRIPTION_STATE_MACHINE.md`

## Modified files

- `.env.example`
- `README.md`
- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/seed.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/app.setup.ts`
- `apps/api/src/common/config/env.validation.ts`
- `apps/api/src/common/filters/global-http-exception.filter.ts`
- `apps/api/src/common/guards/active-subscription.guard.ts`
- `apps/api/src/common/logger/logger.module.ts`
- `apps/api/src/common/policies/authorization-policy.module.ts`
- `apps/api/src/modules/chat/conversation.service.ts`
- `apps/api/src/modules/doctors/doctors.service.ts`
- `apps/api/src/modules/payments/payment-reconciliation.service.ts`
- `apps/api/src/modules/payments/payments.module.ts`
- `apps/api/src/modules/payments/payments.service.ts`
- `apps/api/src/modules/scans/scan-access.ts`
- `docs/API_ENDPOINTS.md`
- `docs/DATABASE_ERD.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/ENVIRONMENT_VARIABLES.md`
- `docs/EXTERNAL_SERVICES.md`
- `docs/IMPLEMENTATION_TASKS.md`
- `docs/MISSING_REQUIREMENTS.md`
- `docs/PAYMENTS_MODULE.md`
- `docs/REQUIREMENTS_TRACEABILITY.md`
- `docs/SECURITY_REQUIREMENTS.md`
