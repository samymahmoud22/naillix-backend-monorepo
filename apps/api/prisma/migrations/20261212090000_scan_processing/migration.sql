BEGIN;
CREATE TYPE "ScanProcessingState" AS ENUM ('draft','queued','processing','completed','failed');
ALTER TABLE nail_scans ALTER COLUMN ai_status DROP NOT NULL,
  ADD COLUMN processing_state "ScanProcessingState" NOT NULL DEFAULT 'completed',
  ADD COLUMN attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  ADD COLUMN lease_until TIMESTAMPTZ(6),
  ADD COLUMN image_limit SMALLINT NOT NULL DEFAULT 3 CHECK (image_limit BETWEEN 1 AND 10),
  ADD COLUMN submission_key UUID,
  ADD COLUMN processed_at TIMESTAMPTZ(6),
  ADD COLUMN failure_code VARCHAR(32);
UPDATE nail_scans SET processing_state = 'failed' WHERE ai_status = 'failed';
ALTER TABLE nail_scans ADD CONSTRAINT scan_processing_lease CHECK ((processing_state='processing') = (lease_until IS NOT NULL));
CREATE UNIQUE INDEX nail_scans_patient_id_submission_key_key ON nail_scans(patient_id, submission_key);
CREATE INDEX nail_scans_processing_state_lease_until_id_idx ON nail_scans(processing_state, lease_until, id);
COMMIT;
