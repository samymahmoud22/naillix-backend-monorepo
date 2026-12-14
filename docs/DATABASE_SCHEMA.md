# Database Schema — Naillix (Second-Pass Audited)

Recommended RDBMS: **PostgreSQL 16+** (`pgcrypto` / `gen_random_uuid()`, `JSONB`, `TSTZRANGE` / exclusion constraints).

---

## 1. Identity, Auth & Preferences

### `users`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK, DEFAULT gen_random_uuid()` | |
| `email` | `VARCHAR(255)` | `UNIQUE, NOT NULL` | |
| `password_hash` | `TEXT` | `NULL` | Nullable for OAuth-only users; Argon2id for email auth |
| `role` | `VARCHAR(20)` | `NOT NULL, CHECK (role IN ('patient','doctor','admin'))` | Single role per account |
| `full_name` | `VARCHAR(150)` | `NOT NULL` | |
| `phone` | `VARCHAR(30)` | `NULL` | |
| `avatar_url` | `TEXT` | `NULL` | |
| `locale` | `VARCHAR(10)` | `DEFAULT 'en'` | `en`, `ar`, `fr` |
| `timezone` | `VARCHAR(50)` | `DEFAULT 'Africa/Cairo'` | GMT+2 |
| `status` | `VARCHAR(20)` | `DEFAULT 'active'` | `active`, `suspended`, `deleted` |
| `email_verified_at` | `TIMESTAMPTZ` | `NULL` | |
| `last_login_at` | `TIMESTAMPTZ` | `NULL` | Shown in Admin Account Details |
| `deleted_at` | `TIMESTAMPTZ` | `NULL` | Soft-delete/anonymize on account deletion |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `oauth_accounts`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `user_id` | `UUID` | `FK -> users.id ON DELETE CASCADE` | |
| `provider` | `VARCHAR(20)` | `NOT NULL, CHECK (provider IN ('google','apple'))` | |
| `provider_user_id` | `VARCHAR(255)` | `NOT NULL` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | `UNIQUE(provider, provider_user_id)` |

### `otp_codes`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `user_id` | `UUID` | `FK -> users.id ON DELETE CASCADE, NULL` | |
| `email` | `VARCHAR(255)` | `NOT NULL` | |
| `purpose` | `VARCHAR(30)` | `NOT NULL` | `email_verify`, `password_reset`, `doctor_invite` |
| `code_hash` | `TEXT` | `NOT NULL` | Hashed 6-digit OTP |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | e.g., 10 minutes |
| `consumed_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `refresh_tokens`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `user_id` | `UUID` | `FK -> users.id ON DELETE CASCADE` | |
| `token_hash` | `TEXT` | `UNIQUE, NOT NULL` | Rotation & revocation support |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | |

### `password_history`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | Enforces "must differ from previous passwords" |
| `user_id` | `UUID` | `FK -> users.id ON DELETE CASCADE` | |
| `password_hash` | `TEXT` | `NOT NULL` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

---

## 2. Profiles, Credentials & Availability

### `patient_profiles`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `user_id` | `UUID` | `PK, FK -> users.id ON DELETE CASCADE` | |
| `date_of_birth` | `DATE` | `NULL` | |
| `gender` | `VARCHAR(20)` | `NULL` | `male`, `female` |
| `allergies` | `JSONB` | `DEFAULT '[]'` | e.g., `["Penicillin", "Latex"]` |
| `medical_conditions` | `JSONB` | `DEFAULT '[]'` | e.g., `["Diabetes", "Psoriasis"]` |
| `inherited_conditions` | `JSONB` | `DEFAULT '[]'` | Cardiology: `Hypertrophic Cardiomyopathy`, `Long QT Syndrome`, `Marfan Syndrome`, `Brugada Syndrome` |
| `current_medications` | `TEXT` | `NULL` | |
| `notes_for_doctor` | `TEXT` | `NULL` | |
| `admin_account_notes` | `TEXT` | `NULL` | Visible in Admin Patient Detail |
| `updated_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `doctor_profiles`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `user_id` | `UUID` | `PK, FK -> users.id ON DELETE CASCADE` | |
| `date_of_birth` | `DATE` | `NULL` | |
| `gender` | `VARCHAR(20)` | `NULL` | |
| `specialty` | `VARCHAR(100)` | `NOT NULL` | e.g., `Dermatology` |
| `bio` | `TEXT` | `NULL` | |
| `years_experience` | `INTEGER` | `DEFAULT 0` | |
| `medical_degree` | `VARCHAR(150)` | `NULL` | |
| `university` | `VARCHAR(200)` | `NULL` | |
| `license_number` | `VARCHAR(100)` | `NULL` | Checked against registry |
| `license_expires_at` | `DATE` | `NULL` | e.g., `2028` |
| `verification_status` | `VARCHAR(30)` | `DEFAULT 'pending'` | `pending`, `verified`, `changes_requested`, `rejected`, `suspended` |
| `verification_notes` | `TEXT` | `NULL` | Admin rejection/change notes |
| `verification_submitted_at` | `TIMESTAMPTZ` | `NULL` | Timestamp of initial submission or resubmission *(Phase 06)* |
| `verification_reviewed_at` | `TIMESTAMPTZ` | `NULL` | Timestamp of latest admin review *(Phase 06)* |
| `verification_reviewed_by_id` | `UUID` | `NULL` | Reviewing admin user ID *(Phase 06)* |
| `verification_version` | `INTEGER` | `NOT NULL DEFAULT 1` | Optimistic concurrency version preventing conflicting admin reviews *(Phase 06)* |
| `verified_at` | `TIMESTAMPTZ` | `NULL` | |
| `clinic_name` | `VARCHAR(200)` | `NULL` | |
| `clinic_city` | `VARCHAR(100)` | `NULL` | e.g., `Cairo` |
| `clinic_address` | `TEXT` | `NULL` | |
| `video_fee_egp` | `NUMERIC(10,2)` | `DEFAULT 250.00` | |
| `chat_fee_egp` | `NUMERIC(10,2)` | `DEFAULT 250.00` | |
| `clinic_fee_egp` | `NUMERIC(10,2)` | `DEFAULT 500.00` | |
| `session_duration_min` | `SMALLINT` | `DEFAULT 30, CHECK (session_duration_min IN (15,30,45))` | |
| `payout_bank_last4` | `VARCHAR(4)` | `NULL` | e.g., `4821` |
| `payout_bank_iban_enc` | `TEXT` | `NULL` | Encrypted bank/IBAN details for Tuesday settlements |
| `rating_avg` | `NUMERIC(3,2)` | `DEFAULT 0.00` | |
| `rating_count` | `INTEGER` | `DEFAULT 0` | |

### `doctor_documents`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `doctor_id` | `UUID` | `FK -> doctor_profiles.user_id ON DELETE CASCADE` | Unique `(doctor_id, doc_type)` constraint *(Phase 06)* |
| `doc_type` | `VARCHAR(30)` | `NOT NULL` | `medical_license`, `national_id`, `specialty_certificate` |
| `file_url` | `TEXT` | `NOT NULL` | Private encrypted S3 key |
| `mime_type` | `VARCHAR(80)` | `NULL` | Magic-byte verified MIME (`application/pdf`, `image/jpeg`, `image/png`) *(Phase 06)* |
| `file_size_bytes` | `INTEGER` | `NOT NULL` | Max 10 MB |
| `status` | `VARCHAR(20)` | `DEFAULT 'pending'` | `pending`, `approved`, `rejected` |
| `review_notes` | `TEXT` | `NULL` | Per-document review feedback *(Phase 06)* |
| `reviewed_at` | `TIMESTAMPTZ` | `NULL` | Timestamp when document was approved/rejected *(Phase 06)* |
| `uploaded_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `doctor_availability`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `doctor_id` | `UUID` | `FK -> doctor_profiles.user_id ON DELETE CASCADE` | |
| `day_of_week` | `SMALLINT` | `NOT NULL, CHECK (day_of_week BETWEEN 0 AND 6)` | `0=Sun .. 6=Sat` |
| `start_time` | `TIME` | `NOT NULL` | |
| `end_time` | `TIME` | `NOT NULL, CHECK (end_time > start_time)` | |
| `is_available` | `BOOLEAN` | `DEFAULT TRUE` | |

---

## 3. AI Nail Scans & Doctor Scan Reviews

### `nail_scans`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `patient_id` | `UUID` | `FK -> users.id ON DELETE RESTRICT` | Retained/anonymized if account deleted |
| `symptoms` | `JSONB` | `DEFAULT '[]'` | `["pain","discoloration","swelling","itching","cracking","other"]` |
| `genetic_diagnosis_flag` | `VARCHAR(20)` | `DEFAULT 'not_sure'` | `yes`, `no`, `not_sure` |
| `patient_note` | `TEXT` | `NULL` | |
| `ai_status` | AiScanStatus | nullable | Existing clinical categories and technical failure. New screening has no approved triage mapping. |
| `processing_state` | ScanProcessingState | required | draft, queued, processing, completed or failed. Existing result rows retain completed or failed. |
| `attempt`, `lease_until` | integer, timestamptz | nonnegative attempts, lease present only during processing | Fenced recovery and bounded retries. |
| `submission_key`, `image_limit` | UUID, smallint | unique per patient when present, limit 1 through 10 | Durable deduplication and original client policy. |
| `processed_at`, `failure_code` | timestamptz, varchar(32) | nullable | Completion timestamp and patient-safe failure. |
| `ai_confidence` | `NUMERIC(5,2)` | `NULL` | e.g., `86.00` |
| `ai_findings` | `JSONB` | `DEFAULT '[]'` | Detected conditions + match %, recommendations, care plan |
| `ai_raw_response` | `JSONB` | `NULL` | One validated release-specific result per image in a single report. |
| `is_report_unlocked` | `BOOLEAN` | `DEFAULT FALSE` | Persisted per-report entitlement. Plus access is evaluated against the current subscription. |
| `review_status` | `VARCHAR(30)` | `DEFAULT 'pending'` | `pending`, `reviewed`, `retake_requested` |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `scan_images`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `scan_id` | `UUID` | `FK -> nail_scans.id ON DELETE CASCADE` | Supports 1–3 (mobile) or up to 10 (web) photos |
| `image_url` | `TEXT` | `NOT NULL` | Private encrypted S3 key |
| `nail_label` | `VARCHAR(60)` | `NULL` | e.g., `Right index finger` |
| `quality_checks` | `JSONB` | `NULL` | `{ lighting: "ok", focus: "ok", distance: "ok" }` |
| `sort_order` | `SMALLINT` | `DEFAULT 1` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `scan_reviews`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `scan_id` | `UUID` | `FK -> nail_scans.id ON DELETE CASCADE` | |
| `doctor_id` | `UUID` | `FK -> users.id ON DELETE RESTRICT` | |
| `action_type` | `VARCHAR(30)` | `NOT NULL` | `clinical_review`, `retake_request` |
| `assessment_text` | `TEXT` | `NULL` | |
| `retake_reasons` | `JSONB` | `DEFAULT '[]'` | `too_blurry`, `poor_lighting`, `wrong_angle`, `not_visible`, `too_far` |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

---

## 4. Consultations, Notes & Ratings

### `consultations`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `patient_id` | `UUID` | `FK -> users.id ON DELETE RESTRICT` | |
| `doctor_id` | `UUID` | `FK -> users.id ON DELETE RESTRICT` | |
| `scan_id` | `UUID` | `FK -> nail_scans.id ON DELETE SET NULL, NULL` | Scan reads require an eligible booked or review relationship. |
| `type` | `VARCHAR(20)` | `NOT NULL, CHECK (type IN ('video','chat','clinic'))` | |
| `status` | `VARCHAR(20)` | `DEFAULT 'pending_payment'` | `pending_payment`, `pending`, `scheduled`, `completed`, `canceled`, `declined` |
| `scheduled_at` | `TIMESTAMPTZ` | `NOT NULL` | |
| `duration_min` | `SMALLINT` | `DEFAULT 30` | |
| `reason_for_visit` | `TEXT` | `NULL` | |
| `fee_egp` | `NUMERIC(10,2)` | `NOT NULL` | |
| `decline_reason` | `TEXT` | `NULL` | |
| `canceled_at` | `TIMESTAMPTZ` | `NULL` | |
| `previous_scheduled_at` | `TIMESTAMPTZ` | Nullable | Most recent previous start. The journal retains each move. |
| `hold_expires_at` | `TIMESTAMPTZ` | Nullable | Deadline for pending payment. |
| `booking_key`, `request_digest` | `UUID`, `CHAR(64)` | Both present or both null | Unique patient/key supports retries. Legacy rows retain nulls. |
| `booking_version` | `INTEGER` | Nonnegative, default 0 | Compare-and-update revision. |
| `cancellation_reason` | `TEXT` | Nullable | Optional participant-supplied cancellation reason. |
| `started_at`, `completed_at` | TIMESTAMPTZ | Nullable | Actual clinical lifecycle timestamps. |
| `video_room_id`, `video_room_sid` | VARCHAR(120) | Nullable, unique room name | Active room name and provider instance. |
| `video_room_expires_at` | TIMESTAMPTZ | Nullable, indexed | Durable room closure deadline. |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |
| **Slot constraints** | | Partial unique doctor/start plus GiST exclusion across the doctor's UTC interval | Cover pending_payment, pending and scheduled records. |
| **Recovery index** | | (status, hold_expires_at) | Finds expired unpaid holds. |

### `video_admissions`

SHA-256 credential digest primary key, consultation UUID foreign key with cascading deletion, authorized participant UUID, provider room instance and indexed expiry. Consumed and expired admissions are deleted. The audit journal retains minimal room and attendance evidence.

### `consultation_notes`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `consultation_id` | `UUID` | `PK, FK -> consultations.id ON DELETE CASCADE` | |
| `doctor_id` | `UUID` | `FK -> users.id` | |
| `impression` | `VARCHAR(30)` | `NOT NULL` | `healthy`, `monitor`, `see_a_doctor` |
| `follow_up_interval` | `VARCHAR(20)` | `DEFAULT 'none'` | `none`, `1_week`, `2_weeks`, `1_month` |
| `notes_for_patient` | `TEXT` | `NOT NULL` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `consultation_ratings`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `consultation_id` | `UUID` | `UNIQUE, FK -> consultations.id ON DELETE CASCADE` | One rating per completed consultation |
| `patient_id` | `UUID` | `FK -> users.id` | |
| `doctor_id` | `UUID` | `FK -> users.id` | |
| `rating` | `SMALLINT` | `NOT NULL, CHECK (rating BETWEEN 1 AND 5)` | |
| `comment` | `TEXT` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

---

## 5. Messaging & Notifications

### `conversations`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `patient_id` | `UUID` | `FK -> users.id` | |
| `doctor_id` | `UUID` | `FK -> users.id` | `UNIQUE(patient_id, doctor_id)` |
| `is_favorite_patient` | `BOOLEAN` | `DEFAULT FALSE` | |
| `is_favorite_doctor` | `BOOLEAN` | `DEFAULT FALSE` | |
| `last_message_at` | `TIMESTAMPTZ` | `NULL` | |

### `messages`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `conversation_id` | `UUID` | `FK -> conversations.id ON DELETE CASCADE` | |
| `sender_id` | `UUID` | `FK -> users.id` | |
| `consultation_id` | `UUID` | `FK -> consultations.id, NULL` | Optional chat consultation link |
| `body` | `TEXT` | `NULL` | |
| `attachment_url` | `TEXT` | `NULL` | Private encrypted S3 key |
| `is_read` | `BOOLEAN` | `DEFAULT FALSE` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `notifications` & `notification_preferences`
- **`notifications` (extended in Migration #12 `20261214174000_notifications_and_delivery`):** `id (PK)`, `user_id (FK -> users.id)`, `category (NotificationCategory)`, `type`, `event_id (UUID, NULL)`, `dedup_key (VARCHAR(160), NULL)`, `locale (VARCHAR(8))`, `template_key (VARCHAR(80))`, `title`, `body`, `resource_type`, `resource_id`, `deep_link`, `metadata (JSONB)`, `is_read`, `read_at`, `created_at`. Unique `(user_id, dedup_key)` prevents duplicate notifications per domain event; indexes cover `(user_id, is_read, created_at DESC)`, `(user_id, category, created_at DESC)`, and `(user_id, created_at DESC, id DESC)` for cursor pagination.
- **`notification_preferences` (extended in Migration #12):** `user_id (PK, FK)`, `appointment_reminders`, `doctor_replies`, `scan_results`, `plan_reminders`, `consultation_requests`, `patient_messages`, `settlement_updates`, `email_enabled`, `push_enabled`, `in_app_enabled`, `admin_alerts (JSONB)`. Security & payment alerts stay enforced.
- **`device_registrations` (Migration #12):** `id (PK)`, `user_id (FK -> users.id ON DELETE CASCADE)`, `session_id (FK -> refresh_tokens.id ON DELETE SET NULL)`, `platform (DevicePlatform: android|ios|web)`, `token_hash (CHAR(64), UNIQUE)`, `token_ciphertext (TEXT, AES-256-GCM)`, `token_preview (VARCHAR(24))`, `app_version`, `device_label`, `locale`, `is_active`, `invalidated_reason`, `last_seen_at`, `created_at`, `updated_at`.
- **`notification_deliveries` (Migration #12):** `id (PK)`, `notification_id (FK -> notifications.id ON DELETE CASCADE)`, `channel (NotificationChannel: in_app|realtime|push|email)`, `device_registration_id (FK -> device_registrations.id ON DELETE SET NULL)`, `dedup_key (VARCHAR(180), UNIQUE)`, `status (NotificationDeliveryStatus: pending|sent|failed|dead_letter|skipped)`, `attempts`, `provider_message_id`, `last_error_code`, `last_error_message`, `next_retry_at`, `delivered_at`, `created_at`, `updated_at`.
- **`processed_domain_events` (Migration #12):** `event_key (VARCHAR(160), PK)`, `source_table (VARCHAR(40))`, `event_type (VARCHAR(80))`, `processed_at (TIMESTAMPTZ)`. Guarantees idempotent consumption of committed `audit_logs` and `chat_events` across restarts and worker retries.

### Phase 15 — Administrative RBAC, Invitations & Account Status History (Migration #13 `20261214183000_admin_rbac_and_invitations`)
- **`admin_roles`:** `id (PK)`, `code (UNIQUE VARCHAR(50))`, `name`, `description`, `permissions (TEXT[])`, `is_system`, `created_at`, `updated_at`. Seeded idempotently with 8 system admin roles.
- **`admin_role_assignments`:** `id (PK)`, `user_id (FK -> users.id ON DELETE CASCADE)`, `role_id (FK -> admin_roles.id ON DELETE RESTRICT)`, `assigned_by`, `assigned_at`, `revoked_at`, `revoked_by`. Partial unique index `uq_admin_active_role_assignment` on `(user_id, role_id) WHERE revoked_at IS NULL`.
- **`admin_invitations`:** `id (PK)`, `email`, `target_user_role (admin|doctor)`, `admin_role_id (FK -> admin_roles.id NULL)`, `token_hash (CHAR(64) UNIQUE)`, `status (AdminInvitationStatus: pending|accepted|revoked|expired)`, `invited_by`, `accepted_by`, `expires_at`, `accepted_at`, `revoked_at`, `revoked_by`, `created_at`. Partial unique index `uq_admin_pending_invitation_email` on `(LOWER(email)) WHERE status = 'pending'`.
- **`account_status_history`:** `id (PK)`, `user_id (FK -> users.id ON DELETE CASCADE)`, `previous_status`, `new_status`, `reason`, `actor_id (FK -> users.id ON DELETE RESTRICT)`, `created_at`. Immutable suspension/reactivation ledger.

### Phase 16 — Administrator TOTP MFA & Recovery Codes (Migration #14 `20261214191500_admin_mfa_and_security`)
- **`admin_mfa_credentials`:** `user_id (UUID PK, FK -> users.id ON DELETE CASCADE)`, `secret_ciphertext (TEXT, AES-256-GCM)`, `is_enabled`, `enrolled_at`, `last_verified_at`, `last_used_step (BIGINT, replay prevention)`, `failed_attempts`, `locked_until`, `created_at`, `updated_at`.
- **`admin_mfa_recovery_codes`:** `id (UUID PK)`, `user_id (FK -> users.id ON DELETE CASCADE)`, `code_hash (CHAR(64), SHA-256)`, `used_at (TIMESTAMPTZ NULL)`, `created_at`. Unique `(user_id, code_hash)`.

---

## 6. Subscriptions, Payments (Paymob), Invoices & Settlements

### `payment_methods`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `user_id` | `UUID` | `FK -> users.id ON DELETE CASCADE` | |
| `provider` | `VARCHAR(30)` | `DEFAULT 'paymob'` | |
| `paymob_token` | `TEXT` | `NOT NULL` | Tokenized card ref (never raw PAN/CVV) |
| `card_brand` | `VARCHAR(30)` | `NULL` | `Visa`, `Mastercard`, `Meeza` |
| `last4` | `VARCHAR(4)` | `NOT NULL` | e.g., `4242` |
| `expiry_month` | `SMALLINT` | `NOT NULL` | |
| `expiry_year` | `SMALLINT` | `NOT NULL` | |
| `is_default` | `BOOLEAN` | `DEFAULT TRUE` | |

### `subscriptions`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `user_id` | `UUID` | `FK -> users.id ON DELETE RESTRICT` | |
| `plan_code` | `VARCHAR(50)` | `NOT NULL` | `naillix_plus_monthly`, `naillix_plus_yearly`, `naillix_pro_monthly`, `naillix_pro_yearly` |
| `status` | `VARCHAR(20)` | `NOT NULL` | `active`, `canceled`, `expired`, `past_due` |
| `payment_method_id` | `UUID` | `FK -> payment_methods.id, NULL` | |
| `current_period_start` | `TIMESTAMPTZ` | `NOT NULL` | |
| `current_period_end` | `TIMESTAMPTZ` | `NOT NULL` | |
| `canceled_at` | `TIMESTAMPTZ` | `NULL` | |

### `payments`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `reference_code` | `VARCHAR(40)` | `UNIQUE, NOT NULL` | e.g., `NLX-2026-004871` |
| `user_id` | `UUID` | `FK -> users.id ON DELETE RESTRICT` | |
| `entity_type` | `VARCHAR(30)` | `NOT NULL` | `subscription`, `consultation`, `ai_report` |
| `entity_id` | `UUID` | `NOT NULL` | |
| `amount_egp` | `NUMERIC(10,2)` | `NOT NULL` | |
| `platform_fee_egp` | `NUMERIC(10,2)` | `DEFAULT 0.00` | Confirmed `0 EGP` in Figma |
| `method` | `VARCHAR(30)` | `NOT NULL` | `bank_card`, `mobile_wallet`, `aman`, `masary`, `valu` |
| `provider` | `VARCHAR(30)` | `DEFAULT 'paymob'` | |
| `paymob_order_id` | `VARCHAR(100)` | `NULL` | |
| `provider_txn_id` | `VARCHAR(100)` | `UNIQUE, NULL` | Enforces webhook idempotency |
| `verified_at` | TIMESTAMPTZ | Nullable | Trusted provider confirmation time. Legacy payments retain null until reconciled. |
| `status` | `VARCHAR(20)` | `NOT NULL` | `pending`, `processing`, `successful`, `failed`, `cancelled`, `refunded` |
| `refunded_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | |

### `invoices`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `invoice_number` | `VARCHAR(40)` | `UNIQUE, NOT NULL` | e.g., `NLX-2026-1127`, `NLX-PRO-2026-1127` |
| `payment_id` | `UUID` | `UNIQUE, FK -> payments.id` | |
| `user_id` | `UUID` | `FK -> users.id` | |
| `billing_period_start` | `DATE` | `NULL` | |
| `billing_period_end` | `DATE` | `NULL` | |
| `pdf_url` | `TEXT` | `NULL` | |

### `settlements` & `settlement_items`
- **`settlements`:** `id (PK)`, `doctor_id (FK -> doctor_profiles.user_id)`, `period_start (DATE)`, `period_end (DATE)`, `scheduled_payout_date (DATE)` (Tuesdays), `total_egp (NUMERIC(10,2))`, `consultations_count (INT)`, `status` (`pending`, `paid`, `failed`, `retrying`), `bank_last4`, `paid_at`.
- **`settlement_items`:** `id (PK)`, `settlement_id (FK)`, `consultation_id (UNIQUE, FK -> consultations.id)`, `payment_id (FK -> payments.id)`, `amount_egp`.

### `audit_logs`
- `id (PK)`, `actor_id (UUID)`, `actor_role`, `action` (`doctor.approved`, `payment.refunded`, `account.deleted`, etc.), `target_type`, `target_id`, `metadata (JSONB)`, `ip_address`, `created_at`.

## Phase 10 chat persistence

Migration `20261212130000_secure_chat` adds `conversations.last_sequence`, and `messages.sequence, client_message_id, request_digest, delivered_at, read_at`. Existing pair uniqueness, sender/consultation foreign keys and read flags remain. Within each thread existing rows are numbered by creation time and UUID. Legacy receipt times and retry keys remain unknown. Unique indexes cover (conversation, sequence) and (conversation, sender, client ID). Current membership is checked against the trusted pair and care evidence at query/write time.

`chat_events` stores one row per (message_id, kind), recipient ID and creation time. `chat_uploads` stores a private object key and indexed lease expiry. The transaction that adopts an object deletes its lease. Neither table adds public attachment URLs. See [delivery semantics](MESSAGE_DELIVERY_FLOW.md).

Migration `20261212131500_chat_membership` validates historical sender membership, rejects direct writes from nonparticipants and prevents moving a thread's clinical history to another patient/doctor pair.

## Phase 11 ledger extensions

Migration `20261212150000_payments` adds nullable `checkout_key`, `integration_id` and `review_reason` to payments. The scoped checkout key, one intent per purpose and entity, provider order and existing unique capture ID constrain duplicates. Payment refunds store a request key, administrator, baseline and requested minor units, creation time and resolution state. PostgreSQL allows one pending or review reservation per payment. Original and refunded amounts remain Decimal(10,2).

## Phase 12 subscription periods

Migration `20261214120000_subscription_periods` adds nullable fields to preserve legacy records. Subscription checkouts store subscription_plan_id, subscription_code, billing_interval, renews_id and checkout_expires_at on the payment. The existing amount_egp column is the original EGP price. New paid periods link through subscriptions.payment_id with a unique foreign key. cancellation_reason stores a bounded reason code. The original positive-length check is retained. PostgreSQL partial unique indexes restrict open checkout per owner and applied renewal per predecessor.

## Phase 13 financial journal

Migration `20261214173000_financial_journal` extends settlements with nullable batch_key, bank_ref, gross, commission and cutoff_at. New batches must balance and contain at least one consultation. Older rows keep their original status and null metadata. The enum adds approved, processing and review. A unique nullable settlement_items.earning_id references the original financial entry.

finance_entries holds immutable EGP Decimal(12,2) facts. Source payment, doctor and consultation are verified on insert and retained as snapshot UUIDs. A unique correction FK points to the reversed fact. Unique operation keys and partial indexes prevent duplicate captures, earnings, commissions, allocations or payouts. payout_attempts has a settlement FK, unique attempt sequence and provider confirmation and one nonfailed attempt per settlement. settlement_issues deduplicates each source UUID and reason. No balance column, historical rewrite or destructive backfill is required. [Financial invariants](FINANCIAL_LEDGER_ARCHITECTURE.md).
