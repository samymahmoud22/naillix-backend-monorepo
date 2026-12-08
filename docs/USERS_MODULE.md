# Users Module Architecture & APIs — Naillix Backend

Base prefix: `/api/v1/users` (all endpoints protected by global `JwtAuthGuard` — no public routes).

---

## 1. Design Principles
- **No Duplication of `/auth/me`:** Current user retrieval continues to use `GET /api/v1/auth/me` (now returning `phone` and `avatarUrl` alongside safe account and doctor verification metadata).
- **Strict DTO Whitelisting (`forbidNonWhitelisted: true`):** Attempts to submit `role`, `status`, `email`, `id`, `passwordHash`, or `emailVerifiedAt` to `/users/me` are rejected with `400 Bad Request`.
- **Deferred Storage Boundary (`IAvatarObjectStoragePort`):** `PATCH /users/me/avatar` validates object key ownership (`avatars/<userId>/...`), MIME type (`image/jpeg|png|webp`), and size (`<= 10 MB`). Binary S3/MinIO upload & EXIF stripping integration is deferred to Phase 05.

---

## 2. Endpoints

| Method | Route | Request DTO | Response DTO | Validation & Authorization |
| :--- | :--- | :--- | :--- | :--- |
| `PATCH` | `/api/v1/users/me` | `UpdateUserPersonalInfoDto` | `UserAccountResponseDto` | `fullName`, `phone`, `locale`, `timezone` (valid IANA TZ); `USER_UPDATE_SELF` |
| `PATCH` | `/api/v1/users/me/avatar` | `UpdateAvatarMetadataDto` | `UserAccountResponseDto` | `storageKey` scoped to `avatars/<userId>/`, `image/jpeg\|png\|webp`, `<= 10 MB` |
| `PATCH` | `/api/v1/users/me/preferences` | `UpdateUserPreferencesDto` | `UserPreferencesResponseDto` | `locale` (`en`, `ar`, `fr`), valid IANA `timezone` |
| `GET` | `/api/v1/users/me/notification-preferences` | — | `NotificationPreferencesResponseDto` | Role-scoped toggles + `securityAndPaymentAlerts: true` (always ON) |
| `PUT` | `/api/v1/users/me/notification-preferences` | `UpdateNotificationPreferencesDto` | `NotificationPreferencesResponseDto` | Blocks patients from doctor/admin toggles (`403`); blocks doctors from admin toggles (`403`) |
| `DELETE` | `/api/v1/users/me` | `DeleteAccountDto` | `DeleteAccountResponseDto` | Password confirmation (`currentPassword`, or `"DELETE"` for passwordless OAuth); blocks active bookings (`409`); anonymizes PII & revokes all sessions |

---

## 3. Account Deletion Lifecycle (`DELETE /api/v1/users/me`)
1. Verifies `PermissionAction.USER_DELETE_SELF` and `currentPassword` against Argon2id hash (or `"DELETE"` for OAuth-only accounts).
2. Blocks deletion (`409 ACTIVE_CONSULTATIONS_EXIST`) if user has `pending` or `scheduled` consultations (`[PENDING PEND-06 / PEND-08]`).
3. Inside an ACID Prisma transaction:
   - Sets `status = 'deleted'`, `deletedAt = NOW()`, `email = "deleted_<id>@anonymized.naillix.local"`, `fullName = "Deleted User"`, clears `phone`, `avatarUrl`, and `passwordHash`.
   - Anonymizes `patient_profiles` / `doctor_profiles` PII while preserving `nail_scans`, `consultations`, `payments`, `subscriptions`, `invoices`, and `settlements` referential integrity (`ON DELETE RESTRICT`).
   - Deletes ephemeral `oauth_accounts`, `otp_codes`, `password_history`, `payment_methods`.
   - Revokes all `refresh_tokens` + sets Redis `auth:revoked:user_before:<userId>` + `auth:revoked:jti:<jti>`.
   - Writes `users.account_deleted` to `audit_logs` without PII.
