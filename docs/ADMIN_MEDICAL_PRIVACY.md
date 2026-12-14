# Admin Medical Privacy Boundaries — Naillix

Administrator status does **not** grant access to Protected Health Information (PHI) or private clinical records.

| Sensitive Resource | Admin Access Rule |
|---|---|
| **Patient Medical Profile** (allergies, conditions, medications, genetic history) | Excluded from `GET /admin/patients` and `GET /admin/patients/:id` |
| **Nail Scan Images & AI Predictions / Reports** | Excluded from `GET /admin/scans` (exposes operational `processingState`, `attempt`, `failureCode`, `isReportUnlocked`, `imagesCount` only); historical AI results cannot be edited |
| **Consultation Clinical Notes** (`impression`, `notesForPatient`) | Excluded from `GET /admin/consultations/:id` (exposes `clinicalNotesPresent: boolean` only) |
| **LiveKit Consultation Rooms & Media Tokens** | Excluded from all admin endpoints; administrators cannot silently join telehealth video calls |
| **Private Patient-Doctor Chat Contents** | No admin endpoint exposes message bodies or chat image URLs |
| **Doctor Verification Identity Documents** (`National ID`, `Medical License`, `Specialty Certificate`) | Restricted exclusively to `verification:documents:read` (`verification_admin` / `super_admin`); every presigned download emits `admin.verification_document_accessed` in `audit_logs` |
