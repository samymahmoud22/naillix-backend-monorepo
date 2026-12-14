# Database Entity-Relationship Diagram (ERD) — Naillix Backend

**RDBMS:** PostgreSQL 16 (`TIMESTAMPTZ` UTC timestamps, UUIDv4 primary keys, `JSONB` structured payloads, partial unique indexes & SQL `CHECK` constraints).  
**ORM:** Prisma 6 (`apps/api/prisma/schema.prisma`).

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ oauth_accounts : "links (CASCADE)"
    users ||--o{ otp_codes : "verifies (CASCADE)"
    users ||--o{ refresh_tokens : "rotates (CASCADE)"
    users ||--o{ password_history : "tracks (CASCADE)"
    users ||--o| patient_profiles : "has (CASCADE)"
    users ||--o| doctor_profiles : "has (CASCADE)"
    users ||--o| notification_preferences : "configures (CASCADE)"
    users ||--o{ notifications : "receives (CASCADE)"
    users ||--o{ payment_methods : "tokenizes (CASCADE)"

    doctor_profiles ||--o{ doctor_documents : "submits (CASCADE)"
    doctor_profiles ||--o{ doctor_availability : "schedules (CASCADE)"
    doctor_profiles ||--o{ settlements : "receives (RESTRICT)"

    users ||--o{ nail_scans : "uploads (RESTRICT)"
    nail_scans ||--o{ scan_images : "contains (CASCADE)"
    nail_scans ||--o{ scan_reviews : "reviewed_via (CASCADE)"
    users ||--o{ scan_reviews : "authors (RESTRICT)"

    users ||--o{ consultations : "books_as_patient (RESTRICT)"
    users ||--o{ consultations : "hosts_as_doctor (RESTRICT)"
    nail_scans |o--o{ consultations : "attached_to (SET NULL)"
    consultations ||--o{ video_admissions : "authorizes (CASCADE)"
    consultations ||--o| consultation_notes : "documented_by (CASCADE)"
    consultations ||--o| consultation_ratings : "rated_by (CASCADE)"
    consultations ||--o| settlement_items : "settled_in (RESTRICT)"

    users ||--o{ conversations : "patient_thread (RESTRICT)"
    users ||--o{ conversations : "doctor_thread (RESTRICT)"
    conversations ||--o{ messages : "contains (CASCADE)"
    consultations |o--o{ messages : "linked_chat (SET NULL)"

    plans ||--o{ subscriptions : "governs (RESTRICT)"
    payment_methods |o--o{ subscriptions : "renews_with (SET NULL)"
    users ||--o{ subscriptions : "holds (RESTRICT)"
    users ||--o{ payments : "pays (RESTRICT)"
    payments ||--o| invoices : "generates (RESTRICT)"
    payments ||--o{ settlement_items : "funds (RESTRICT)"
    settlements ||--o{ settlement_items : "aggregates (CASCADE)"
    users |o--o{ audit_logs : "performs (SET NULL)"

    users {
        uuid id PK
        varchar email UK
        text password_hash
        UserRole role
        UserStatus status
        timestamptz deleted_at
    }
    patient_profiles {
        uuid user_id PK,FK
        jsonb allergies
        jsonb medical_conditions
        jsonb inherited_conditions
    }
    doctor_profiles {
        uuid user_id PK,FK
        varchar specialty
        DoctorVerificationStatus verification_status
        timestamptz verification_submitted_at
        int verification_version
        decimal video_fee_egp
        decimal chat_fee_egp
        decimal clinic_fee_egp
        smallint session_duration_min
        decimal rating_avg
    }
    doctor_documents {
        uuid id PK
        uuid doctor_id FK
        DoctorDocumentType doc_type UK
        varchar mime_type
        int file_size_bytes
        DocumentVerificationStatus status
    }
    nail_scans {
        uuid id PK
        uuid patient_id FK
        AiScanStatus ai_status
        ScanProcessingState processing_state
        uuid submission_key
        int attempt
        timestamptz lease_until
        decimal ai_confidence
        boolean is_report_unlocked
        ScanReviewStatus review_status
        timestamptz deleted_at
    }
    video_admissions {
        string digest PK
        uuid consultation_id FK
        uuid participant_id
        varchar room_sid
        timestamptz expires_at
    }
    consultations {
        uuid id PK
        uuid patient_id FK
        uuid doctor_id FK
        uuid scan_id FK
        ConsultationType type
        ConsultationStatus status
        timestamptz scheduled_at
        smallint duration_min
        timestamptz previous_scheduled_at
        timestamptz hold_expires_at
        uuid booking_key
        string request_digest
        int booking_version
        timestamptz started_at
        timestamptz completed_at
        varchar video_room_id UK
        varchar video_room_sid
        timestamptz video_room_expires_at
        text cancellation_reason
        decimal fee_egp
    }
    plans {
        uuid id PK
        varchar code UK
        UserRole target_role
        PlanBillingInterval billing_interval
        decimal price_egp
        boolean is_price_confirmed
    }
    payments {
        uuid id PK
        varchar reference_code UK
        timestamptz verified_at
        PaymentEntityType entity_type
        uuid entity_id
        decimal amount_egp
        varchar provider_txn_id UK
        PaymentStatus status
    }
```

---

## 2. Custom PostgreSQL Partial Unique Indexes & Check Constraints

Implemented via versioned SQL migration (`0002_constraints_and_partial_indexes`):

1. **Concurrent Appointment Double-Booking Prevention (`ADR-002`):**
   ```sql
   CREATE UNIQUE INDEX "uq_doctor_active_slot"
     ON "consultations" ("doctor_id", "scheduled_at")
     WHERE "status" IN ('pending_payment', 'pending', 'scheduled');
   ```
   - Guarantees at the storage engine level that two concurrent booking or rescheduling transactions for the same `(doctor_id, scheduled_at)` cannot both commit while a slot is held or scheduled.
   - Cancelled or declined consultations automatically release the slot for new bookings.

2. **Single Default Payment Card per User:**
   ```sql
   CREATE UNIQUE INDEX "uq_user_default_payment_method"
     ON "payment_methods" ("user_id")
     WHERE "is_default" = true;
   ```

3. **Domain `CHECK` Constraints:**
   - `doctor_profiles`: `session_duration_min IN (15, 30, 45)`, `video_fee_egp >= 0`, `chat_fee_egp >= 0`, `clinic_fee_egp >= 0`, `years_experience >= 0`, `rating_avg BETWEEN 0 AND 5`, `rating_count >= 0`.
   - `doctor_documents`: `file_size_bytes > 0 AND file_size_bytes <= 10485760` (max 10 MB).
   - `doctor_availability`: `day_of_week BETWEEN 0 AND 6`, `end_time > start_time`.
   - `nail_scans`: `ai_confidence IS NULL OR (ai_confidence >= 0 AND ai_confidence <= 100)`.
   - `consultations`: `fee_egp >= 0`, `duration_min IN (15, 30, 45)`, `patient_id <> doctor_id`.
   - `consultation_ratings`: `rating BETWEEN 1 AND 5`.
   - `conversations`: `patient_id <> doctor_id`.
   - `payment_methods`: `expiry_month BETWEEN 1 AND 12`.
   - `plans`: `price_egp >= 0`.
   - `subscriptions`: `current_period_end > current_period_start`.
   - `payments`: `amount_egp >= 0`, `platform_fee_egp >= 0`, `refunded_amount_egp >= 0 AND refunded_amount_egp <= amount_egp`.
   - `settlements`: `total_egp >= 0`, `consultations_count >= 0`, `period_end >= period_start`.

---

## 3. Foreign Key Deletion & Record Preservation Policy (`ADR-005`)

- **Cascade on Ephemeral Auth/Profile Sub-Records (`ON DELETE CASCADE`):** `oauth_accounts`, `otp_codes`, `refresh_tokens`, `password_history`, `patient_profiles`, `doctor_profiles`, `doctor_documents`, `doctor_availability`, `scan_images`, `consultation_notes`, `consultation_ratings`, `messages`, `notifications`, `notification_preferences`, `payment_methods`, `settlement_items` (when parent settlement deleted).
- **Restrict on Financial & Clinical Ledgers (`ON DELETE RESTRICT`):** `nail_scans.patient_id`, `scan_reviews.doctor_id`, `consultations.patient_id`, `consultations.doctor_id`, `subscriptions.user_id`, `payments.user_id`, `invoices.payment_id`, `invoices.user_id`, `settlements.doctor_id`, `settlement_items.consultation_id`, `settlement_items.payment_id`.
- **Soft-Deletion Support:** `users.deleted_at` (`status = 'deleted'`) and `nail_scans.deleted_at` preserve clinical/payment referential integrity without implementing unconfirmed auto-purge retention windows (`[PENDING PEND-08]`).

## Phase 10 chat relations

```mermaid
erDiagram
    USERS ||--o{ CONVERSATIONS : patient
    USERS ||--o{ CONVERSATIONS : doctor
    CONVERSATIONS ||--o{ MESSAGES : orders
    USERS ||--o{ MESSAGES : sends
    CONSULTATIONS o|--o{ MESSAGES : authorizes
    MESSAGES ||--o{ CHAT_EVENTS : records
```

A staging row in `chat_uploads` exists before a message owns the object. Committing the message consumes that independent row. The thread remains unique per patient/doctor pair.

## Phase 11 financial relationships

A patient owns payments and invoice metadata. A payment identifies its consultation via entity type and entity ID, has at most one invoice and can have multiple refund requests. Each refund references its original payment and requesting administrator. The consultation retains its original doctor for later settlement assessment.

## Phase 12 billing relationships

Each subscription payment targets a plan and may identify a previous subscription through renews_id. Its entity_id reserves the next subscription UUID. A verified payment can fund one new subscription period through the unique subscriptions.payment_id foreign key. A period can have several renewal attempts and at most one verified successor. Older rows retain nullable payment links. Payment receipts and refunds keep their existing relationships.

## Phase 13 financial relationships

```mermaid
erDiagram
    settlements ||--o{ payout_attempts : attempts
    settlements ||--o{ settlement_items : includes
    finance_entries o|--o| settlement_items : funds
    finance_entries o|--o| finance_entries : compensates
```

The insert trigger checks source snapshots against consultations and payments. Journal identity fields and polymorphic settlement_issues.source_id remain independent of operational deletion cascades. A destination fingerprint and last four digits are preserved in the batch. Only the doctor profile stores ciphertext.

## Phase 14 notification & delivery relationships

```mermaid
erDiagram
    users ||--o{ notifications : receives
    users ||--o| notification_preferences : configures
    users ||--o{ device_registrations : registers
    refresh_tokens o|--o{ device_registrations : binds
    notifications ||--o{ notification_deliveries : tracks
    device_registrations o|--o{ notification_deliveries : targets
```

`processed_domain_events` tracks durable `audit_logs` and `chat_events` consumption independently by `event_key`. Unique `(user_id, dedup_key)` on `notifications` and unique `dedup_key` on `notification_deliveries` enforce idempotency across retries and reconciliation sweeps.

## Phase 15 administrative RBAC & invitation relationships

```mermaid
erDiagram
    users ||--o{ admin_role_assignments : holds
    admin_roles ||--o{ admin_role_assignments : grants
    users ||--o{ admin_invitations : invites
    admin_roles o|--o{ admin_invitations : assigns
    users ||--o{ account_status_history : records
```

Partial unique indexes enforce a single active assignment per `(user_id, role_id)` and a single pending invitation per lowercased email. Revoked assignments remain persisted to provide full administrative access history and immediate zero-permission enforcement.

## Phase 16 administrator MFA relationships

```mermaid
erDiagram
    users ||--o| admin_mfa_credentials : protects
    users ||--o{ admin_mfa_recovery_codes : recovers
```

TOTP secrets are stored exclusively as AES-256-GCM ciphertext; recovery codes are stored exclusively as SHA-256 hashes with single-use `used_at` timestamps.
