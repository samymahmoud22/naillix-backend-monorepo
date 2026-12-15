# Release Validation Matrix — Naillix Backend (Phase 17)

Honest readiness classification across every major backend module. Local test passage does **not** imply production clinical or financial readiness.

| Module | Functional | Automated Tests | Security | Local Perf | Real External Integration | Readiness Classification |
|---|---|---|---|---|---|---|
| **Auth & Sessions** | Complete (Core) | Unit + E2E PASS | Argon2id, JWT rotation, Redis revoke, OAuth re-auth (`TASK-04.3`) | Verified | Google/Apple OAuth `PENDING_CONFIGURATION` | Ready for staging; OAuth blocked on keys |
| **Users, Patients, Doctors & Storage** | Complete | Unit + Int + E2E PASS | BOLA/IDOR, EXIF strip, private S3, ClamAV adapter | Verified (`0.15ms` dir) | Prod `clamd` sidecar pending | Ready for staging; ClamAV infra in Phase 18 |
| **Doctor Verification** | Complete | Unit + E2E PASS | Granular `verification:documents:read`, audited presigned URLs | Verified | Prod `clamd` sidecar pending | Ready for staging |
| **AI Nail Scanning** | Core Complete; **`TASK-07.2` Open** | Unit + Int + E2E + 19 Pytest PASS | Private S3, entitlement PDF, no SSRF | Local model verified | **Clinical validation pending (`BLK-07`)** | **Blocked for real clinical use** (`BLK-06/07/08`) |
| **Appointments & Consultations** | Complete | Unit + Int + E2E + 50x Concurrency PASS | Partial unique + GiST exclusion, single-use LiveKit tickets | 50x race `57.4ms` | Prod LiveKit/TURN `PENDING_CONFIGURATION` | Ready for staging; prod video blocked (`BLK-10`) |
| **Chat & Socket.IO** | Complete | Unit + Int + E2E + 2-Proc PASS | Room membership, Redis pub/sub, no leaks | 20x reject `43.2ms` | Retention policy `PENDING_BUSINESS_APPROVAL` | Ready for staging |
| **Payments, Refunds & Subscriptions** | Complete (Core) | Unit + Int + E2E + 20x Concurrency PASS | Paymob HMAC-SHA512, server pricing, idempotency | 20x capture verified | Paymob `PENDING_CONFIGURATION`; pricing unapproved | **Blocked for real financial use** (`BLK-11/12/13`) |
| **Doctor Settlements & Ledger** | Complete (Core) | Unit + Int + E2E + 15x Concurrency PASS | Append-only DB trigger, AES-256-GCM IBAN, UUID separation | Verified | Payout rail & commission pending | **Blocked for real financial use** (`BLK-14/15`) |
| **Notifications & Background Jobs** | Complete (Core) | Unit + Int + E2E + 2-Proc PASS | Encrypted FCM tokens, PHI-free templates, Mailpit verified | 61 events `1.79s` | Live FCM `PENDING_CONFIGURATION`; reminders disabled | Ready for staging; live push blocked (`BLK-16`) |
| **Admin Dashboard & MFA** | Complete | Unit + Int + E2E PASS | 8 roles, 26 perms live DB, TOTP MFA + recovery + step-up, CSV escape | Dash `65.5ms` | Prod `ADMIN_MFA_REQUIRED=true` enforced | Ready for staging |
