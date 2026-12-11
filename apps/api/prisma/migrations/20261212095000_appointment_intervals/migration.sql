BEGIN;
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE consultations
  ADD COLUMN booking_key uuid,
  ADD COLUMN request_digest char(64),
  ADD COLUMN booking_version integer NOT NULL DEFAULT 0 CHECK (booking_version >= 0),
  ADD COLUMN cancellation_reason text,
  ADD CONSTRAINT chk_consultation_booking_request CHECK ((booking_key IS NULL) = (request_digest IS NULL));
CREATE UNIQUE INDEX consultations_patient_id_booking_key_key ON consultations(patient_id, booking_key);
CREATE INDEX consultations_status_hold_expires_at_idx ON consultations(status, hold_expires_at);
-- UTC timestamp arithmetic keeps the indexed expression immutable across session timezones.
ALTER TABLE consultations ADD CONSTRAINT ex_doctor_active_interval EXCLUDE USING gist (
  doctor_id WITH =,
  tsrange(scheduled_at AT TIME ZONE 'UTC',
          (scheduled_at AT TIME ZONE 'UTC') + duration_min * interval '1 minute', '[)') WITH &&
) WHERE (status IN ('pending_payment', 'pending', 'scheduled'));
COMMIT;
