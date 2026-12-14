# Phase 13 — Doctor settlements and financial management

TASK-13.1 core is implemented locally from baseline `13f65a9546922248433271ee330c9a9322d0661e`. No money moved. Incoming Paymob verification remains `PENDING_CONFIGURATION`. Outbound execution remains `PENDING_PROVIDER_CONFIGURATION`. The commission decision is `PENDING_BUSINESS_APPROVAL`. Nothing in the deterministic test adapter authorizes a bank transfer.

## Scope and design

The [requirements matrix](FINANCIAL_REQUIREMENTS_MATRIX.md) reconciles the extracted doctor, admin and Arabic web flows with FR-33 and TASK-13.1. The [15 HTTP operations](DOCTOR_SETTLEMENTS_MODULE.md) expose the doctor's own summary, payments, adjustments, batches, status and masked bank information. Narrowly granted administrators can review, approve, hold, report, export and access the disabled dispatch boundary. [Flutter integration](SETTLEMENT_FLUTTER_INTEGRATION.md) covers the client contract. No frontend, dashboard or Phase 14 delivery was added.

The [earnings flow](DOCTOR_EARNINGS_FLOW.md) reuses existing booking, consultation, verification, Pro eligibility, payment confirmation and refund logic. Patient identity, medical content, full bank numbers and provider credentials stay out of reports. Password reauthentication, AES-256-GCM, masked views and destination fingerprints protect the [bank boundary](BANK_ACCOUNT_SECURITY.md). Ownership verification remains open.

The [immutable journal](FINANCIAL_LEDGER_ARCHITECTURE.md) preserves gross payment evidence independently from earned liabilities. The [commission snapshot](COMMISSION_POLICY.md) is fixed per earning. Without an effective, explicitly approved rate, gross stays pending with no allocatable net. No rate, fee, minimum, hold, penalty or tax is assumed. A separate release decision is required for previously unresolved periods.

The [weekly scheduler](WEEKLY_SETTLEMENT_SCHEDULER.md) prepares eligible outstanding work through the latest elapsed Tuesday in the business timezone. The default is Africa/Cairo. The cutoff is deliberately unset. Settlement operations use a [state machine](SETTLEMENT_STATE_MACHINE.md) with one durable attempt reference per dispatch. The first confirmed failure can follow the Wednesday path in tests. An uncertain result is investigated using the existing reference. [Provider assessment](PAYOUT_PROVIDER_INTEGRATION.md) and [manual reconciliation](SETTLEMENT_RECONCILIATION.md) describe remaining external acceptance steps.

## Exact local consistency checks

The isolated test instantiated both a deterministic collection provider and TestRail. The integration case exercised AppointmentsService.create, a signed callback and provider inquiry, acceptance by the assigned doctor, active care, completion, batch review and payout. The fixture shifted only its synthetic appointment into the active window after acceptance to avoid waiting for the next day. The batch test used a simulated future Tuesday. The 1000 basis points and 09:00 cutoff are synthetic inputs only.

| Verified stage | Assertion in EGP |
|---|---|
| Booking and capture | 123.45 captured, 0.00 earned before completion, no batch |
| Completion and replay | One gross earning of 123.45 |
| Per-visit rounding | 12.345 rounded half up to 12.35, leaving 111.10 |
| Subsequent policy change | Original rate and 111.10 unchanged |
| Two concurrent preparations | One batch and one item, 111.10 allocated, 0.00 available |
| Review, competing approvals and competing payouts | One approval, one provider submission, one payout of 111.10 |
| Reconciliation | No discrepancy on the matched original payment or batch |
| Refund after payout and repeated inquiry | 10.00 posted once, 111.10 paid retained, one review case |
| Additional refund cases | 3.45 partial and 123.45 full refunds before allocation both block release |
| Failure, timeout and restart | Failed reserve reversed once. Confirmed failure retried. Lost response resolved through inquiry without resubmission |

Additional tests exercise suspended accounts, expired Pro, bank masking and authenticated encryption, cross-doctor isolation, forged inputs, missing grants, unknown transfer evidence, refund races, scheduler recovery, rolled-back batch creation, protected journal rows, compensating entries and currency enforcement. [Report semantics](FINANCIAL_REPORTING.md) distinguish posted activity from the current disposition of an earning cohort.

## Persistence

The additive [schema migration](DATABASE_SCHEMA.md) extends existing settlement and item records with nullable snapshot fields for old data. It introduces finance_entries, payout_attempts and settlement_issues. Existing bank columns are reused. Both naillix_test and naillix_dev report eleven applied migrations, validated financial constraints, the three partial uniqueness indexes and the append-only trigger. Prisma validation, generation and migration status passed. No reset or blanket historical accrual took place. Pre-migration mismatches go to investigation. See the [ERD](DATABASE_ERD.md).

## Regression evidence

| Suite | Phase 12 | Phase 13 | New |
|---|---:|---:|---:|
| NestJS unit | 115 | 133 | 18 |
| PostgreSQL / service integration | 64 | 83 | 19 |
| NestJS E2E | 66 | 72 | 6 |
| FastAPI pytest | 19 | 19 | 0 |
| **Distinct passing cases** | **264** | **307** | **43** |

Both consecutive full E2E runs passed 72 cases. Repeated cases count once. Existing authentication, verification, AI scans and PDFs, booking concurrency, consultations, payments, refunds, subscriptions, chat and entitlement tests passed. The trained FastAPI model reported ready. Pytest emitted one Starlette TestClient deprecation warning. PostgreSQL, Redis, Mailpit and MinIO reported healthy. Isolated test storage, Redis and database were used.

The separate two-process Socket.IO check verified authorized delivery, replay, missed-message recovery and exclusion of unauthorized clients. The LiveKit check decoded audio and video for both participants and checked signed attendance and termination. The media logs also reported a v1 signaling handshake fallback and an Opus codec warning. API readiness and Swagger JSON returned 200. Swagger exposes 105 paths and 119 operations. Formatting, lint, type checks and build passed.

The full npm audit returned 21 moderate development dependency findings and exit status 1. Production-only audit returned zero reported findings, with no high or critical findings in either report. No dependency, lockfile or forced upgrade changes were made. See [audit background](DEPENDENCY_SECURITY_AUDIT.md).

## Reproduce safely

1. Start the local infrastructure, verify the isolated test URLs and storage and run Prisma validate, generate and migrate deploy with the correct environment. Preserve the existing development database.
2. Run `npm run test:int --workspace=@naillix/api -- settlements` and `npm run test:e2e --workspace=@naillix/api -- settlements`. These suites supply test-only financial grants, keys, policy, cutoffs and providers. Use the specific doctor and reference from the fixture for comparisons. The isolated journal retains synthetic snapshots across runs.
3. With the normal API, request /api/v1/doctors/me/earnings using a verified Pro test doctor. Confirm that pending gross cannot be dispatched and that an unrelated user receives no access. Test the reviewer CSV with only synthetic records. Never provide actual bank data or production secrets.
4. Run the root format, lint, typecheck, build, unit and test:int scripts. Start the local model service, set SCAN_TEST_AI_URL, run test:e2e twice, and run the FastAPI pytest suite. Use scripts/verify-consultation-media.cjs with MEDIA_TEST_PYTHON and scripts/verify-chat-processes.cjs against the built API. Run both npm audit modes.
5. Inspect /api/docs-json, /api/v1/health/ready, the financial audit trail and the exact assertions in the test table. Follow the manual review guide for a mismatch. Do not manually overwrite journal rows.

## Remaining approvals

PEND-05, bank ownership, merchant enrollment, calendar and cutoff, commission, commercial earning timing, disputed refunds, held balances, account suspension and historic statement access need product or provider decisions. Controlled key rotation and load testing of whole-period reports and large batches remain production work. No external payment or payout acceptance is claimed. TASK-07.2, clinical validation and earlier unresolved tasks remain pending. The [task tracker](IMPLEMENTATION_TASKS.md) stops this change at Phase 13.

## Created files

- `apps/api/prisma/migrations/20261214173000_financial_journal/migration.sql`
- `apps/api/src/modules/settlements/admin-settlements.service.ts`
- `apps/api/src/modules/settlements/bank.service.ts`
- `apps/api/src/modules/settlements/commission-policy.ts`
- `apps/api/src/modules/settlements/financial-ledger.ts`
- `apps/api/src/modules/settlements/financial-reporting.ts`
- `apps/api/src/modules/settlements/payout-provider.ts`
- `apps/api/src/modules/settlements/settlement-calculation.ts`
- `apps/api/src/modules/settlements/settlement-policy.spec.ts`
- `apps/api/src/modules/settlements/settlement-policy.ts`
- `apps/api/src/modules/settlements/settlement-reconciliation.ts`
- `apps/api/src/modules/settlements/settlement-scheduler.ts`
- `apps/api/src/modules/settlements/settlement.dto.ts`
- `apps/api/src/modules/settlements/settlements.controller.ts`
- `apps/api/src/modules/settlements/settlements.module.ts`
- `apps/api/test/settlement-fixture.ts`
- `apps/api/test/settlements.e2e-spec.ts`
- `apps/api/test/settlements.int-spec.ts`
- `docs/BANK_ACCOUNT_SECURITY.md`
- `docs/COMMISSION_POLICY.md`
- `docs/DOCTOR_EARNINGS_FLOW.md`
- `docs/DOCTOR_SETTLEMENTS_MODULE.md`
- `docs/FINANCIAL_LEDGER_ARCHITECTURE.md`
- `docs/FINANCIAL_REPORTING.md`
- `docs/FINANCIAL_REQUIREMENTS_MATRIX.md`
- `docs/PAYOUT_PROVIDER_INTEGRATION.md`
- `docs/PHASE_13_REPORT.md`
- `docs/SETTLEMENT_FLUTTER_INTEGRATION.md`
- `docs/SETTLEMENT_RECONCILIATION.md`
- `docs/SETTLEMENT_STATE_MACHINE.md`
- `docs/WEEKLY_SETTLEMENT_SCHEDULER.md`

## Modified files

- `.env.example`
- `README.md`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/app.setup.ts`
- `apps/api/src/common/config/env.validation.ts`
- `apps/api/src/common/filters/global-http-exception.filter.ts`
- `apps/api/src/common/logger/logger.module.ts`
- `apps/api/src/modules/consultations/consultations.service.ts`
- `apps/api/src/modules/payments/payment-reconciliation.service.ts`
- `docs/API_ENDPOINTS.md`
- `docs/DATABASE_ERD.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/ENVIRONMENT_VARIABLES.md`
- `docs/EXTERNAL_SERVICES.md`
- `docs/IMPLEMENTATION_TASKS.md`
- `docs/MISSING_REQUIREMENTS.md`
- `docs/RBAC_PERMISSIONS_MATRIX.md`
- `docs/REQUIREMENTS_TRACEABILITY.md`
- `docs/SECURITY_REQUIREMENTS.md`
