# Admin Audit Logs — Naillix

## 1. Read-Only Immutable Endpoints (`audit:read`)
- `GET /api/v1/admin/audit-logs`: Cursor-paginated (`(createdAt DESC, id DESC)` base64url cursor, max 100/page) with filters `action`, `actorId`, `targetType`, `targetId`, `from`, `to`.
- `GET /api/v1/admin/audit-logs/:id`: Single event detail; viewing a detail entry itself writes `admin.audit_log_viewed` into `audit_logs`.
- **Immutability:** No `PUT`, `PATCH`, or `DELETE` endpoints exist for `audit_logs`.

## 2. Output Sanitization
`sanitizeAuditMetadata()` recursively strips sensitive fields before returning any audit record:
- Redacts `password`, `passwordHash`, `otp`, `otpCode`, `codeHash`, `token`, `accessToken`, `refreshToken`, `tokenHash`, `tokenCiphertext`, `fcmToken`, `iban`, `ibanCiphertext`, `bankAccount`, `presignedUrl`, `signedUrl`, `messageBody`, `clinicalNotes`, `diagnosis`, `nationalId`, and any key matching `/secret|password|token|iban|presigned/i`.
- Replaces any string containing `X-Amz-Signature=` with `[REDACTED_URL]`.
