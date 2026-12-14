-- Phase 16: Administrator TOTP MFA & Single-Use Recovery Codes (non-destructive, additive)

CREATE TABLE "admin_mfa_credentials" (
  "user_id" UUID NOT NULL,
  "secret_ciphertext" TEXT NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT false,
  "enrolled_at" TIMESTAMPTZ(6),
  "last_verified_at" TIMESTAMPTZ(6),
  "last_used_step" BIGINT,
  "failed_attempts" SMALLINT NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_mfa_credentials_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "admin_mfa_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "admin_mfa_recovery_codes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "code_hash" CHAR(64) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_mfa_recovery_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "admin_mfa_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "admin_mfa_recovery_codes_user_id_code_hash_key" ON "admin_mfa_recovery_codes"("user_id", "code_hash");
CREATE INDEX "admin_mfa_recovery_codes_user_id_used_at_idx" ON "admin_mfa_recovery_codes"("user_id", "used_at");
