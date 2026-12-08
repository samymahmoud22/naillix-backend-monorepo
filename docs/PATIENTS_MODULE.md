# Patients Module — Naillix Backend (`PatientsModule`)

**Files:**
- `apps/api/src/modules/patients/patients.module.ts`
- `apps/api/src/modules/patients/patients.controller.ts`
- `apps/api/src/modules/patients/patients.service.ts`
- `apps/api/src/modules/patients/dto/patients.dto.ts`

All endpoints under `/api/v1/patients` enforce `JwtAuthGuard` and `@Roles(UserRole.patient)` plus `AuthorizationPolicyService.assertPermission(..., PermissionAction.PATIENT_PROFILE_MANAGE)`. Doctors or admins attempting to call patient self-service endpoints receive `403 Forbidden`.

---

## 1. Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/patients/me` | Auto-provisions `patient_profiles` if absent, resolves short-lived signed avatar URL, computes `isProfileComplete`, and returns live counts (`scansCount`, `doctorsCount`, `consultationsCount`) |
| `PUT` | `/api/v1/patients/me` | Updates `dateOfBirth` (past date >= `1900-01-01`), `gender`, deduplicated trimmed `allergies`, `medicalConditions`, `inheritedConditions`, `currentMedications`, and `notesForDoctor` inside an ACID transaction |
| `POST` | `/api/v1/patients/me/avatar` | Accepts multipart `file` (max 10 MB JPEG/PNG/WebP), validates magic bytes, strips EXIF metadata via `sharp`, uploads privately to S3/MinIO via `S3AvatarStorageAdapter`, updates `users.avatarUrl`, cleans up on rollback, deletes previous avatar object, and returns presigned URL metadata |

---

## 2. Privacy & Security Guarantees

- **Strict Mass-Assignment Prevention:** Global `ValidationPipe` (`whitelist: true, forbidNonWhitelisted: true`) rejects disallowed properties (`role`, `status`, `emailVerifiedAt`, `id`) with `400 Bad Request`.
- **Audit Log Hygiene:** `PUT /api/v1/patients/me` writes `patients.profile_updated` to `audit_logs` containing only `{ updatedFields }` (never raw allergies, conditions, or medications).
- **Private Avatar URLs:** Avatars are never stored as public URLs; responses return short-lived presigned GET URLs generated dynamically by `StorageService`.
