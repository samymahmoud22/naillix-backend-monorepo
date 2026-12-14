-- Phase 15: Administrative RBAC, Invitations & Account Status History (non-destructive, additive)

CREATE TYPE "AdminInvitationStatus" AS ENUM ('pending', 'accepted', 'revoked', 'expired');

CREATE TABLE "admin_roles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(50) NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "description" TEXT NOT NULL,
  "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "is_system" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_roles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "admin_roles_code_key" ON "admin_roles"("code");

CREATE TABLE "admin_role_assignments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "role_id" UUID NOT NULL,
  "assigned_by" UUID,
  "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ(6),
  "revoked_by" UUID,
  CONSTRAINT "admin_role_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "admin_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "admin_role_assignments_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "admin_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "admin_role_assignments_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "admin_role_assignments_revoked_by_fkey" FOREIGN KEY ("revoked_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "admin_role_assignments_user_id_revoked_at_idx" ON "admin_role_assignments"("user_id", "revoked_at");
CREATE INDEX "admin_role_assignments_role_id_revoked_at_idx" ON "admin_role_assignments"("role_id", "revoked_at");
CREATE UNIQUE INDEX "uq_admin_active_role_assignment" ON "admin_role_assignments"("user_id", "role_id") WHERE "revoked_at" IS NULL;

CREATE TABLE "admin_invitations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "email" VARCHAR(255) NOT NULL,
  "target_user_role" "UserRole" NOT NULL DEFAULT 'admin',
  "admin_role_id" UUID,
  "token_hash" CHAR(64) NOT NULL,
  "status" "AdminInvitationStatus" NOT NULL DEFAULT 'pending',
  "invited_by" UUID NOT NULL,
  "accepted_by" UUID,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "revoked_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "admin_invitations_admin_role_id_fkey" FOREIGN KEY ("admin_role_id") REFERENCES "admin_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "admin_invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "admin_invitations_accepted_by_fkey" FOREIGN KEY ("accepted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "admin_invitations_revoked_by_fkey" FOREIGN KEY ("revoked_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "admin_invitations_token_hash_key" ON "admin_invitations"("token_hash");
CREATE INDEX "admin_invitations_email_status_idx" ON "admin_invitations"("email", "status");
CREATE INDEX "admin_invitations_status_expires_at_idx" ON "admin_invitations"("status", "expires_at");
CREATE UNIQUE INDEX "uq_admin_pending_invitation_email" ON "admin_invitations"(LOWER("email")) WHERE "status" = 'pending';

CREATE TABLE "account_status_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "previous_status" "UserStatus" NOT NULL,
  "new_status" "UserStatus" NOT NULL,
  "reason" TEXT NOT NULL,
  "actor_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "account_status_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_status_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "account_status_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "account_status_history_user_id_created_at_idx" ON "account_status_history"("user_id", "created_at" DESC);
CREATE INDEX "account_status_history_actor_id_created_at_idx" ON "account_status_history"("actor_id", "created_at" DESC);

-- Seed system administrative roles idempotently
INSERT INTO "admin_roles" ("code", "name", "description", "permissions", "is_system")
VALUES
  (
    'super_admin',
    'Super Administrator',
    'Full platform administration, role governance, invitations, and operational oversight (settlement payout/approval still requires separate financial UUID grants).',
    ARRAY[
      'dashboard:read','dashboard:financial',
      'patients:read','doctors:read','accounts:suspend',
      'verification:read','verification:documents:read','verification:decide',
      'invitations:manage','roles:manage',
      'appointments:read','consultations:read','scans:ops_read',
      'payments:read','payments:refund','payments:reconcile',
      'plans:manage','subscriptions:read',
      'settlements:read','settlements:approve','settlements:execute',
      'audit:read','exports:operational','exports:financial',
      'system:health_read','jobs:read'
    ],
    true
  ),
  (
    'user_admin',
    'User Administrator',
    'Manages patient and doctor account lifecycle, suspensions, and operational appointment visibility without clinical or financial privileges.',
    ARRAY['dashboard:read','patients:read','doctors:read','accounts:suspend','appointments:read','consultations:read','audit:read'],
    true
  ),
  (
    'verification_admin',
    'Medical Verification Administrator',
    'Reviews doctor credentials, accesses verification identity documents under audit, and issues verification decisions.',
    ARRAY['dashboard:read','doctors:read','verification:read','verification:documents:read','verification:decide','audit:read'],
    true
  ),
  (
    'financial_reviewer',
    'Financial Reviewer',
    'Read-only financial reporting, payment inspection, settlement review, and sanitized financial exports without refund or payout execution.',
    ARRAY['dashboard:read','dashboard:financial','payments:read','subscriptions:read','settlements:read','exports:financial','audit:read'],
    true
  ),
  (
    'settlement_approver',
    'Settlement Approver',
    'Reviews and approves doctor settlement batches (requires matching SETTLEMENT_APPROVERS grant; cannot execute payouts).',
    ARRAY['dashboard:read','dashboard:financial','payments:read','settlements:read','settlements:approve','audit:read'],
    true
  ),
  (
    'settlement_operator',
    'Settlement Execution Operator',
    'Dispatches approved doctor settlement batches (requires matching SETTLEMENT_OPERATORS grant; cannot approve batches).',
    ARRAY['dashboard:read','dashboard:financial','settlements:read','settlements:execute','audit:read'],
    true
  ),
  (
    'operational_support',
    'Operational Support',
    'Read-only operational visibility into users, schedules, AI processing health, and system diagnostics without clinical, financial, or mutation privileges.',
    ARRAY['dashboard:read','patients:read','doctors:read','appointments:read','consultations:read','scans:ops_read','system:health_read'],
    true
  ),
  (
    'readonly_analyst',
    'Read-Only Analyst',
    'Aggregated dashboard and read-only operational/financial analytics without exports, audit logs, or mutations.',
    ARRAY['dashboard:read','dashboard:financial','patients:read','doctors:read','appointments:read','consultations:read','subscriptions:read','payments:read'],
    true
  )
ON CONFLICT ("code") DO NOTHING;
