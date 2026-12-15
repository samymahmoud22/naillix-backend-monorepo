# Unit & Automated Test Coverage Report — Phase 17

## 1. Coverage Execution Observation (Honest Limitation)
Running `npm run test:cov` on this Windows host with **Node.js v24.14.0** encountered a native V8/Jest coverage access violation (`exit code 3221225477` / `0xC0000005` under `--coverageProvider=v8`, and a `ts-jest`/Istanbul instrumentation error under default coverage) when instrumenting suites that load native C++ addons (`sharp` / `argon2`).
- **No fabricated coverage percentages are reported.**
- Full statement/branch/function/line coverage collection MUST run on Linux Node 22 LTS inside GitHub Actions CI (Phase 18).

## 2. Verified Functional Coverage by Domain (341 Distinct Passing Tests)
| Module / Domain | Unit Suites | Integration Suites | E2E Suites |
|---|---:|---:|---:|
| Config, Health, Exception Filter, Guards, Policies | 6 | 1 (`database`) | 1 (`app`) |
| Auth, Password, OAuth JWKS, OTP, Refresh Rotation | 2 | — | 1 (`auth`) |
| Users, Profiles, Patients, Doctors, Storage, Avatars | 3 | 1 (`storage`) | 2 (`users`, `patients-doctors`) |
| Doctor Verification & Document Security | 1 | — | 1 (`verification`) |
| AI Nail Scanning & FastAPI Inference | 1 (+19 pytest) | 1 (`scan-worker`) | 1 (`scans`) |
| Appointments & Concurrency (10/25/50) | 1 | 2 (`appointments`, `concurrency`) | 1 (`appointments`) |
| Consultations & LiveKit Video | 2 | 1 (`consultations`) | 1 (`consultations`) |
| Chat & Socket.IO Multi-Instance | 1 | 1 (`chat`) | 1 (`chat`) + 2-proc script |
| Payments, Refunds, Subscriptions, Entitlements | 3 | 2 (`payments`, `subscriptions`) | 2 (`payments`, `subscriptions`) |
| Settlements, Financial Ledger, Bank Encryption | 1 | 2 (`settlements`, `concurrency`) | 1 (`settlements`) |
| Notifications, FCM, Mailpit, BullMQ Recovery | 3 | 2 (`notifications`, `concurrency`) | 1 (`notifications`) + 2-proc script |
| Admin Dashboard, Granular RBAC, MFA, Security Hardening | 2 | 1 (`admin`) | 2 (`admin`, `security-hardening`) |
