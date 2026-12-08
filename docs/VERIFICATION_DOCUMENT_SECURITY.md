# Verification Document Security Architecture — Naillix

## 1. Storage & Bucket Controls

- **Private S3/MinIO Bucket:** Configured via `StorageService` using pinned MinIO digest `cgr.dev/chainguard/minio@sha256:b76ffa2ab2e8ce1e2616995370c6c512c8acca40643f3c4240be6b1a67ae504c` locally (`naillix-private-media` dev / `naillix-test-media` isolated tests).
- **Zero Public Access:** Enforced via `PutPublicAccessBlock` + explicit bucket `Deny` policy blocking anonymous `s3:GetObject` (`403 AccessDenied`).
- **User-Scoped Unique Keys:** Stored under `verification-docs/<doctorUserId>/<uuid>.<ext>`. Path traversal (`..`, `\`, URLs) and cross-doctor key access throw `400`/`403`.

---

## 2. Content Inspection & Untrusted PDF Handling

- **Never Trust Extensions or `Content-Type` Headers:**
  - `StorageService.detectDocumentMagicBytes` inspects binary headers (`%PDF-1.`/`%PDF-2.`, JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`).
  - Executables (`MZ...`), spoofed MIME types, empty buffers, and payloads exceeding `VERIFICATION_DOC_MAX_BYTES` (10 MB default, configurable) are rejected with `400`.
- **JPEG / PNG Sanitization:** Re-encoded via `sharp` without keeping metadata, stripping EXIF, GPS, IPTC, and XMP headers.
- **PDF Untrusted Content Controls:**
  - `validatePdfStructure` verifies `%PDF-` header, object definitions (`obj` / `endobj`), and trailing `%%EOF` marker.
  - Rejects PDFs containing `/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/AA`, or `/EmbeddedFile`.
  - Stored and served exclusively with `Content-Disposition: attachment` (`ResponseContentDisposition: attachment; filename="..."`) and verified `ResponseContentType`, preventing inline browser execution.
- **Malware Scanning Integration Boundary (`IMalwareScannerPort`):**
  - `StorageModule` binds `MALWARE_SCANNER_PORT` to `NoopUnconfiguredMalwareScannerAdapter`, which explicitly reports `malwareScanStatus: 'scanner_not_configured'` until ClamAV or an external AV engine is configured. No document is falsely reported as malware-free.

---

## 3. Access Control, Presigned URLs & Audit Hygiene

- **Presigned GET URLs Only:** Short-lived (`S3_PRESIGNED_TTL_SEC=300` default); cross-user requests fail with `403`, expired URLs fail with `403`.
- **Lifecycle Cleanup:** DB transaction failures delete newly uploaded MinIO objects; document replacements delete superseded MinIO objects after transaction commit.
- **No Sensitive Log Leakage:** Audit logs (`doctors.verification_*`, `admin.verification_document_accessed`) record actor, target, document ID, doc type, MIME type, size, and status transitions — never raw file contents, National ID numbers, license secrets, or signed URLs.
