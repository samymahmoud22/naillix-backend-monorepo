# Doctor Verification Workflow & State Diagram — Naillix

## 1. Confirmed Lifecycle

1. Doctor registers (`role: 'doctor'`) and verifies email via 6-digit OTP (`doctor_profiles.verificationStatus = 'pending'`, `verificationSubmittedAt = null`).
2. Doctor completes professional info via `PUT /api/v1/doctors/me` (`specialty`, `medicalDegree`, `university`, `licenseNumber`, `clinicName`, etc.).
3. Doctor uploads the 3 confirmed credentials via `POST /api/v1/doctors/me/documents`:
   - `medical_license`
   - `national_id`
   - `specialty_certificate`
4. Doctor calls `POST /api/v1/doctors/me/verification/submit`. Server validates readiness, sets `verificationSubmittedAt = now`, dispatches email, and records `doctors.verification_submitted`.
5. Admin inspects queue (`GET /api/v1/admin/doctors`), detail (`GET /api/v1/admin/doctors/:id`), and downloads docs via audited presigned attachment URLs (`GET /api/v1/admin/doctors/:id/documents/:documentId/download`).
6. Admin executes `POST /api/v1/admin/doctors/:id/verify`:
   - `approve` -> `verified` (requires submitted complete app & zero rejected docs).
   - `request_changes` -> `changes_requested` (requires `reason`; optional `rejectedDocTypes[]`).
   - `reject` -> `rejected` (requires `reason`; allows document replacement & resubmission per Figma).
7. When `changes_requested` or `rejected`, doctor replaces flagged docs (`POST /api/v1/doctors/me/documents`) and calls `POST /api/v1/doctors/me/verification/resubmit` -> returns to `pending` awaiting admin review.

---

## 2. Verification State Diagram

```mermaid
stateDiagram-v2
    [*] --> PendingUnsubmitted: Register doctor (verificationSubmittedAt = null)
    PendingUnsubmitted --> PendingSubmitted: POST /submit (complete profile + 3 docs)
    PendingSubmitted --> Verified: Admin approve
    PendingSubmitted --> ChangesRequested: Admin request_changes (with reason)
    PendingSubmitted --> Rejected: Admin reject (with reason)
    ChangesRequested --> PendingSubmitted: Replace flagged docs + POST /resubmit
    ChangesRequested --> Verified: Admin approve (when docs valid)
    ChangesRequested --> Rejected: Admin reject
    Rejected --> PendingSubmitted: Replace rejected docs + POST /resubmit
    Verified --> ChangesRequested: Admin revoke / request_changes
    Verified --> Rejected: Admin revoke / reject
    PendingUnsubmitted --> Suspended: Account suspended (Phase 15)
    Verified --> Suspended: Account suspended (Phase 15)
```

---

## 3. Forbidden Transitions Blocked by `VerificationStatePolicy`

- Submitting without required profile fields (`specialty`, `medicalDegree`, `university`, `licenseNumber`) or missing any of the 3 docs (`400 INCOMPLETE_APPLICATION`).
- Duplicate `POST /submit` while already `pending` and submitted (`409 DUPLICATE_SUBMISSION`).
- Approving an unsubmitted or incomplete application (`400 APPLICATION_NOT_SUBMITTED` / `400 INCOMPLETE_APPLICATION`).
- Approving directly from `rejected` without doctor resubmission (`400 INVALID_STATE_TRANSITION`).
- Duplicate `approve` when already `verified` (`409 ALREADY_VERIFIED`).
- Replacing documents directly while `verified` (`409 ALREADY_VERIFIED`) or `suspended` (`403 DOCTOR_SUSPENDED`).
- Concurrent conflicting admin reviews (`409 CONFLICTING_VERIFICATION_DECISION`).
