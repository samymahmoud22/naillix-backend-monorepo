# Architecture Decision Records (ADRs) — Naillix Backend

---

## ADR-001: Modular Monolith (NestJS) + Isolated AI Microservice (FastAPI)
- **Status:** Accepted
- **Decision:** Build the core backend as a NestJS Modular Monolith and isolate ML inference in a Python FastAPI service.
- **Rationale:** Keeps transactional business logic (auth, bookings, Paymob, settlements) in one strongly typed codebase with ACID PostgreSQL transactions, while letting Python/PyTorch scale independently.

## ADR-002: PostgreSQL Partial Unique Index for Concurrent Bookings
- **Status:** Accepted
- **Decision:** Enforce slot exclusivity with `UNIQUE (doctor_id, scheduled_at) WHERE status IN ('pending_payment', 'pending', 'scheduled')` plus a 15-minute BullMQ hold-expiry job.
- **Rationale:** Application-level checks alone fail under race conditions; PostgreSQL guarantees zero double-bookings for both initial checkout and rescheduling (`409 Conflict`).

## ADR-003: Refresh Token Rotation with Reuse Detection
- **Status:** Accepted
- **Decision:** Store SHA-256 hashes of refresh tokens in `refresh_tokens` with `family_id`. Rotate on every `/auth/refresh`; revoke the entire family if a rotated token is reused.
- **Rationale:** Limits blast radius of stolen refresh tokens without forcing frequent user logouts.

## ADR-004: Private S3 Object Storage + EXIF Stripping + Pre-Signed URLs
- **Status:** Accepted
- **Decision:** Strip EXIF/GPS metadata with `sharp`, store all medical/identity files in a private S3-compatible bucket (AES-256), and serve only via 5-minute pre-signed URLs.
- **Rationale:** Protects patient/doctor privacy and ensures role/ownership checks run on every file access.

## ADR-005: Soft-Delete & PII Anonymization for Account Deletion
- **Status:** Accepted (Retention Window `[PENDING]`)
- **Decision:** `DELETE /users/me` requires `currentPassword`, revokes all tokens, anonymizes user PII (`users`, `patient_profiles`), and retains anonymized financial/clinical ledger rows via `ON DELETE RESTRICT`.
- **Rationale:** Prevents breaking Paymob audit trails, doctor settlements, and clinical records while honoring user deletion requests.

## ADR-006: Database-Driven Pricing Plans (`plans` Table)
- **Status:** Accepted (Final Pricing `[PENDING]`)
- **Decision:** Store all plan prices (`Naillix Plus`, `Naillix Pro`, `AI Report` unlock) in a configurable `plans` table rather than hardcoding Figma sample prices (`199`, `1790`, `599`, `5390`, `149` EGP).
- **Rationale:** Figma prices are unconfirmed reference numbers; DB configuration allows instant pricing updates without code deployments.

---

## Pending Business Decisions (`[PENDING]` — Do Not Hardcode)

| ID | Unresolved Question | Impacted Modules |
| :--- | :--- | :--- |
| **PEND-01** | AI Report Monetization: `Naillix Plus` subscription vs. `149 EGP` pay-per-report vs. hybrid | `scans`, `subscriptions`, `payments` |
| **PEND-02** | Final confirmed pricing for `Naillix Plus`, `Naillix Pro`, and `AI Report` | `plans` seed data, `payments` |
| **PEND-03** | Max photos per scan standard (3 mobile vs. 10 web) | `scans` validation config |
| **PEND-04** | Telehealth Video SDK vendor choice (LiveKit vs. Agora) | `consultations` video-token |
| **PEND-05** | Doctor Tuesday settlement payout rail (Paymob Payouts API vs. manual Admin bank batch) & doctor bank IBAN onboarding UI | `settlements`, `doctors` |
| **PEND-06** | Automated vs. Admin-approved Paymob refund for cancellations > 2 hours before start time | `appointments`, `payments`, `admin` |
| **PEND-07** | AI model endpoint contract, supported condition taxonomy, and quality thresholds | `apps/ai-service`, `scans` |
| **PEND-08** | Legal medical record retention period after account deletion | `users`, `scans`, `consultations` |
