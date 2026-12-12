# Phase 11 — Paymob payments

## Scope and acceptance

The server implements consultation checkout, payment confirmation, receipt history, private PDF download, saved-method management, administrative refund requests and inquiry. Merchant onboarding and external sandbox acceptance remain **PENDING_CONFIGURATION**. No live financial operations were performed.

The Phase 10 baseline was commit `d41c8cf5cd4b729002d4b2ed35761ce8250f33ab`, with 193 automated tests, 8 migrations and 79 documented API operations. Phase 11 adds the financial module without changing the approved booking fee, subscription plans or doctor commissions.

The extracted checkout and billing screens informed hosted checkout, success/failure display, invoice downloads and saved-method management. Clinic and video bookings use the existing fee snapshot. The report-purchase and subscription screens leave a pricing decision open. The administrative routes cover transaction investigation, reconciliation and refund management. [Figma analysis](FIGMA_ANALYSIS.md) · [Implementation tasks](IMPLEMENTATION_TASKS.md).

## Financial guarantees checked locally

- An authenticated patient initiates checkout against an owned, unexpired booking. The server snapshots the EGP fee, converts it to integer minor units and creates one intention per booking.
- The provider adapter verifies the server-to-server transaction via inquiry. Webhook authentication uses the Paymob transaction HMAC field order. Confirmation checks the provider account, integration, environment, order, amount and currency.
- A capture, financial audit, receipt and eligible booking transition commit together. A late capture is recorded for review. Doctor acceptance and the existing consultation, video, chat and report access policies still apply.
- A scoped refund request reserves the refundable balance. The provider refund response is associated with its request in the audit journal. Authenticated inquiry on the original transaction establishes the cumulative refunded amount. Uncertain outcomes retain the reservation.
- An administrator can page review events, inspect payment state and invoke inquiry. Owners can retrieve payment and receipt history, update default method references and remove an unused method. Token enrollment is pending merchant setup.

## Verification

| Suite | Phase 10 | Phase 11 | Change |
|---|---:|---:|---:|
| NestJS unit | 85 | 107 | +22 |
| PostgreSQL and service integration | 30 | 47 | +17 |
| NestJS E2E | 59 | 62 | +3 |
| FastAPI pytest | 19 | 19 | 0 |
| **Distinct passing tests** | **193** | **235** | **+42** |

Both consecutive full E2E runs passed all 62 tests with the trained FastAPI service configured. Their repeated cases count once. Pytest emitted one Starlette TestClient dependency deprecation warning. Swagger exposed 81 paths and 94 operations, including 15 new payment and billing operations.

The scoped fixtures exercised simultaneous checkout and confirmation, cancellation and expiration races, a rebooked slot, provider timeout recovery, unsigned and cross-merchant callbacks, partial and full refund bounds, child-refund evidence and invoice ownership. The concurrent refund test exposed a PostgreSQL lock cycle involving the administrator audit foreign key. The corrected account lock serializes operations while allowing the foreign-key check. The full integration suite passed after the correction. The adapter tests use synthetic responses and perform no provider network calls.

The two-process Socket.IO smoke test verified authorized messaging, replay deduplication, missed-message recovery and revoked-recipient exclusion. The two-party LiveKit smoke test decoded audio and video on both clients and verified signed attendance and termination. Local Prisma validation, client generation, build and type checking passed. Both database migration status checks reported up to date.

The final lint and Prettier checks passed. A fresh API listener returned HTTP 200 for readiness and the Swagger JSON document.

## Environment and dependency audit

The additive migration `20261212150000_payments` is present in both `naillix_dev` and `naillix_test`. Both databases have nine completed migrations. Financial tests used `naillix_test`, isolated Redis and the private test bucket. PostgreSQL, Redis, MinIO and Mailpit reported healthy. The FastAPI readiness endpoint identified the loaded trained model.

The full npm audit went from 28 findings (7 high and 21 moderate) to 21 moderate findings. The production-only audit went from 7 high to zero reported findings. After a clean install, Prisma's config module resolved deepmerge-ts 8.0.2 and effect 3.22.6. Nodemailer, Sharp and Zod were also upgraded. The remaining findings affect development tooling. Registry results are specific to this lockfile. [Dependency chains, advisories and mitigations](DEPENDENCY_SECURITY_AUDIT.md).

## External acceptance and open decisions

The workspace had no Paymob merchant credentials or integration IDs. Real sandbox intention creation, checkout, actual callback HMAC and refund confirmation require a configured Egyptian merchant account. Merchant-specific wallet, kiosk, valU and tokenization acceptance remain open. Only the deterministic provider was used in financial lifecycle tests.

Product and release owners still need to decide cancellation compensation, late captures, legal tax-invoice data, individual AI report purchase versus subscription, token consent and retention, and future settlement policy. TASK-07.2 and earlier outstanding production items retain their existing status. Phase 12 and payouts have separate task owners.

## Reproduction and handoff

1. Apply the migration with the existing Prisma deployment workflow, preserving development data. Run Prisma validate and generate. Use the isolated test database, Redis and object store for regression.
2. Run format, lint, typecheck, build, Nest unit tests and `npm run test:int`. Start FastAPI with the trained model and point `SCAN_TEST_AI_URL` at its local listener. Run `npm run test:e2e` twice and the FastAPI pytest suite.
3. With the API built, run `node --env-file=.env scripts/verify-chat-processes.cjs` and `node --env-file=.env scripts/verify-consultation-media.cjs`. The media verification uses the existing LiveKit test Python environment through `MEDIA_TEST_PYTHON`.
4. For authorized merchant sandbox testing, follow the setup guide, compare captured identifiers and record acceptance separately. [Sandbox setup](PAYMOB_SANDBOX_SETUP.md) · [Egypt API references](PAYMOB_INTEGRATION.md).
5. Flutter and support teams can use the HTTP contract and state transitions to distinguish payment capture, appointment acceptance and refund resolution. [API contract](PAYMENTS_MODULE.md) · [Flutter flow](PAYMENT_FLUTTER_INTEGRATION.md) · [Payment state machine](PAYMENT_STATE_MACHINE.md) · [Reconciliation](PAYMENT_RECONCILIATION.md).
