# Doctor Verification Module — Naillix Backend (`DoctorVerificationModule`)

**Files:**
- `apps/api/src/modules/verification/verification.module.ts`
- `apps/api/src/modules/verification/doctor-verification.controller.ts`
- `apps/api/src/modules/verification/admin-verification.controller.ts`
- `apps/api/src/modules/verification/doctor-verification.service.ts`
- `apps/api/src/modules/verification/verification-state.policy.ts`
- `apps/api/src/modules/verification/verification-notifications.service.ts`
- `apps/api/src/modules/verification/dto/verification.dto.ts`

Registered in `AppModule` ahead of `DoctorsModule` so static `/doctors/me/*` routes always bind ahead of `/doctors/:id` (`ParseUUIDPipe`).

---

## 1. Endpoints

### Doctor Self-Service (`@Roles(UserRole.doctor)`)
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/doctors/me/verification` | Current verification status, readiness check (`missingProfileFields`, `missingDocTypes`, `rejectedDocTypes`), `canSubmit`, `canResubmit`, `documents`, `history` |
| `GET` | `/api/v1/doctors/me/verification/history` | Doctor's chronological audit timeline |
| `GET` | `/api/v1/doctors/me/documents` | Uploaded document metadata (no raw MinIO keys or permanent URLs) |
| `POST` | `/api/v1/doctors/me/documents` | Multipart upload (`docType`, `file`) for `medical_license`, `national_id`, `specialty_certificate` |
| `GET` | `/api/v1/doctors/me/documents/:docType/download` | Short-lived attachment presigned download URL for own uploaded doc |
| `POST` | `/api/v1/doctors/me/verification/submit` | Initial submission once profile & all 3 documents are complete |
| `POST` | `/api/v1/doctors/me/verification/resubmit` | Resubmission from `changes_requested` or `rejected` once rejected docs are replaced |

### Administrative Verification (`@Roles(UserRole.admin)`)
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/admin/doctors` | Paginated application list (`status`, `submittedOnly`, `q`, `page`, `limit`) |
| `GET` | `/api/v1/admin/doctors/:id` | Detailed application view, license details, readiness flags, doc metadata, and audit history |
| `GET` | `/api/v1/admin/doctors/:id/verification-history` | Chronological verification audit timeline |
| `GET` | `/api/v1/admin/doctors/:id/documents/:documentId/download` | Audited short-lived attachment presigned download URL for admin review |
| `POST` | `/api/v1/admin/doctors/:id/verify` | Concurrent-safe review decision (`approve`, `request_changes`, `reject`) with reason, optional `rejectedDocTypes[]`, and checklist |

---

## 2. Database Integration & Concurrency

Additive, non-destructive migration `20261208204500_doctor_verification_workflow` adds:
- `doctor_profiles`: `verification_submitted_at`, `verification_reviewed_at`, `verification_reviewed_by_id`, `verification_version` (optimistic concurrency lock).
- `doctor_documents`: `mime_type`, `review_notes`, `reviewed_at`, and unique constraint `(doctor_id, doc_type)`.

`adminReviewApplication` executes inside a Prisma ACID transaction using `updateMany({ where: { userId, verificationStatus, verificationVersion } })`. Conflicting simultaneous reviews fail deterministically with `409 Conflict` (`CONFLICTING_VERIFICATION_DECISION`).

---

## 3. Directory & Notification Boundaries

- **Directory & Guard Gate:** Unverified (`pending`, `changes_requested`, `rejected`) and `suspended` doctors are excluded from `GET /api/v1/doctors` / `GET /api/v1/doctors/:id` and blocked (`403 Forbidden`) by `VerifiedDoctorGuard`. Revoking a verified doctor's status immediately removes discovery and guard access. Figma screens explicitly state *"Your verification stays valid. You need an active plan to receive patients"*, confirming `Naillix Pro` gating alongside verification.
- **Notifications (`VerificationNotificationsService`):** Dispatches transactional emails via `MailService` (Mailpit locally) for `submitted`, `approved`, `changes_requested`, and `rejected`. Full in-app `notifications` feed persistence and FCM push delivery belong to Phase 14.
