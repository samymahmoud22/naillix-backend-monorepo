# Private S3/MinIO Storage Architecture — Naillix Backend (`StorageModule`)

## 1. Overview & Configuration

`StorageModule` (`apps/api/src/common/storage/storage.module.ts`) is a `@Global()` NestJS module providing `StorageService` (`apps/api/src/common/storage/storage.service.ts`) and `S3AvatarStorageAdapter` (`apps/api/src/common/storage/avatar-storage.port.ts`).

| Setting | Dev / Default Value | Test Isolation Value | Purpose |
| :--- | :--- | :--- | :--- |
| `S3_ENDPOINT` | `http://localhost:9000` | `http://localhost:9000` | MinIO S3 API locally; AWS S3 / R2 in production |
| `S3_BUCKET` / `TEST_S3_BUCKET` | `naillix-private-media` | `naillix-test-media` | `StorageService` automatically selects `TEST_S3_BUCKET` whenever `NODE_ENV=test` or `JEST_WORKER_ID` is set |
| `S3_FORCE_PATH_STYLE` | `true` | `true` | Path-style addressing required by local MinIO |
| `S3_PRESIGNED_TTL_SEC` | `300` (clamped `1..3600`) | `300` (testable down to `1s`) | Short-lived presigned GET/PUT URL expiration |

Docker Compose runs `cgr.dev/chainguard/minio:latest` as container `naillix-minio` with a dependency-free bash `/dev/tcp` HTTP `200` healthcheck against `http://127.0.0.1:9000/minio/health/live`.

---

## 2. Security Controls

1. **Private Bucket Enforcement (`ensurePrivateBucket`):**
   - Creates the configured bucket if absent.
   - Applies `PutPublicAccessBlockCommand` blocking public ACLs and policies.
   - Attaches an explicit bucket policy denying anonymous (`Principal: "*"`) `s3:GetObject` requests (`403 AccessDenied`).
2. **Magic-Byte Validation (`detectImageMagicBytes`):**
   - Inspects leading binary signatures rather than trusting client extensions or `Content-Type` headers:
     - JPEG: `FF D8 FF`
     - PNG: `89 50 4E 47 0D 0A 1A 0A`
     - WebP: `RIFF....WEBP`
   - Rejects executables (`MZ...`), PDFs on image routes, empty files, oversized payloads (`> 10 MB`), and MIME-spoofed uploads (`400 BadRequestException`).
3. **Metadata & EXIF/GPS Removal (`sanitizeAndStripMetadata`):**
   - Decodes every uploaded image through `sharp(..., { failOn: 'error', limitInputPixels: 40_000_000 }).rotate()` and re-encodes without keeping metadata, stripping EXIF, GPS, IPTC, and XMP headers before uploading to S3/MinIO with `ACL: 'private'`.
4. **Key Hygiene, Ownership & Lifecycle Cleanup:**
   - Generates unique user-scoped keys (`<folder>/<userId>/<uuid>.<ext>`).
   - `validateObjectKeySyntax` rejects `..`, backslashes `\`, external URLs (`http://`, `https://`), and cross-folder keys.
   - `assertKeyOwnedByUser` rejects cross-user presigned download requests (`403 ForbiddenException`).
   - `PatientsService.uploadAvatar` and `DoctorsService.uploadAvatar` delete the uploaded MinIO object if the Prisma transaction fails, and delete the previous replaced avatar object after committing the new key.

---

## 3. Health Integration

`HealthService` injects `StorageService` and calls `storageService.checkHealth()` in `GET /api/v1/health` and `GET /api/v1/health/ready`, reporting `checks.storage` (`up | down | not_configured`) and `storageLatencyMs` (verbose mode) and throwing `503 ServiceUnavailableException` if storage is `down`.
