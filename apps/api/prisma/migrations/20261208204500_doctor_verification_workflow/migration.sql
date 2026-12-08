-- Phase 06: Additive, non-destructive doctor verification metadata, concurrency lock & document uniqueness

-- DropIndex
DROP INDEX IF EXISTS "doctor_documents_doctor_id_doc_type_idx";

-- AlterTable
ALTER TABLE "doctor_documents"
ADD COLUMN "mime_type" VARCHAR(80),
ADD COLUMN "review_notes" TEXT,
ADD COLUMN "reviewed_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "doctor_profiles"
ADD COLUMN "verification_reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN "verification_reviewed_by_id" UUID,
ADD COLUMN "verification_submitted_at" TIMESTAMPTZ(6),
ADD COLUMN "verification_version" INTEGER NOT NULL DEFAULT 1;

-- Safe non-destructive backfill for pre-existing verified or reviewed doctor profiles
UPDATE "doctor_profiles"
SET "verification_submitted_at" = COALESCE("verified_at", "updated_at")
WHERE "verification_status" <> 'pending'
  AND "verification_submitted_at" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "doctor_documents_doctor_id_doc_type_key" ON "doctor_documents"("doctor_id", "doc_type");

-- CreateIndex
CREATE INDEX "doctor_profiles_verification_status_verification_submitted__idx" ON "doctor_profiles"("verification_status", "verification_submitted_at");
