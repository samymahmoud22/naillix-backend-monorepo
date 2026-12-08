# Doctors Module — Naillix Backend (`DoctorsModule`)

**Files:**
- `apps/api/src/modules/doctors/doctors.module.ts`
- `apps/api/src/modules/doctors/doctors.controller.ts`
- `apps/api/src/modules/doctors/doctors.service.ts`
- `apps/api/src/modules/doctors/dto/doctors.dto.ts`

Route registration in `DoctorsController` places static self-service routes (`me`, `me/avatar`, `me/availability`) ahead of `:id` (`ParseUUIDPipe`) so Express never captures `me` as a UUID parameter.

---

## 1. Doctor Self-Service Endpoints (`@Roles(UserRole.doctor)`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/doctors/me` | Returns doctor profile, `verificationStatus`, `hasActiveProSubscription`, `isProfileComplete`, fees, weekly availability, and live dashboard counters (`patientsCount`, `pendingScansCount`, `todayVisitsCount` in `Africa/Cairo`). Never selects `payoutBankIbanEnc` |
| `PUT` | `/api/v1/doctors/me` | Updates `dateOfBirth`, `gender`, `specialty`, `bio`, `yearsExperience`, `medicalDegree`, `university`, `licenseNumber`, `licenseExpiresAt`, `clinicName`, `clinicCity`, `clinicAddress`, `videoFeeEgp`, `chatFeeEgp`, `clinicFeeEgp`, `sessionDurationMin` (`15 \| 30 \| 45`). Rejects protected fields (`verificationStatus`, `verifiedAt`, `ratingAvg`, `role`) via `ValidationPipe` (`400`) |
| `POST` | `/api/v1/doctors/me/avatar` | Multipart avatar upload (`file`, max 10 MB JPEG/PNG/WebP) with magic-byte check, `sharp` EXIF stripping, MinIO private upload, DB rollback cleanup, and old-avatar deletion |
| `GET` | `/api/v1/doctors/me/availability` | Returns doctor `timezone` and ordered weekly `DoctorAvailability` slots (`dayOfWeek 0..6`, `HH:mm`) |
| `PUT` | `/api/v1/doctors/me/availability` | Validates optional IANA `timezone` and `slots[]` via `validateAvailabilitySlots` (rejects `endTime <= startTime`, exact duplicates, and overlapping same-day slots with `OVERLAPPING_AVAILABILITY`, while permitting contiguous slots such as `09:00-12:00` + `12:00-16:00`), then atomically replaces `doctor_availability` |

---

## 2. Authenticated Doctor Discovery Endpoints

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/doctors` | Authenticated (`JwtAuthGuard`) | Paginated search (`q`, `specialty`, `consultationType`, `location`, `minFee`, `maxFee`, `minRating`, `availableToday` in `Africa/Cairo`, `sort=top_rated\|best_price\|experience`, `page`, `limit`) |
| `GET` | `/api/v1/doctors/:id` | Authenticated (`JwtAuthGuard`) | Public doctor summary + `timezone` + anonymized recent reviews (`First L.`, e.g. `Omar K.`); returns `404` if doctor is unverified, suspended, deleted, or lacks active `Naillix Pro` |

**Visibility & Privacy Rules (`buildEligibleDoctorWhere`):**
- Only doctors matching ALL criteria appear in discovery:
  1. `verificationStatus = 'verified'`
  2. `user.status = 'active'`, `user.deletedAt IS NULL`, `user.emailVerifiedAt IS NOT NULL`
  3. Active `subscriptions` row with `planCode LIKE 'naillix_pro%'`, `status IN ('active', 'canceled')`, and `currentPeriodEnd > now`
- Zero PII/sensitive leakage: directory and detail responses never include `email`, `phone`, `licenseNumber`, `verificationNotes`, `payoutBankIbanEnc`, or full reviewer names.
