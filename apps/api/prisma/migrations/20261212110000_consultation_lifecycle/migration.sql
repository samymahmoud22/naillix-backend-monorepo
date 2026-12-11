BEGIN;
ALTER TABLE consultations ADD COLUMN started_at timestamptz(6), ADD COLUMN completed_at timestamptz(6), ADD COLUMN video_room_sid varchar(120), ADD COLUMN video_room_expires_at timestamptz(6);
CREATE UNIQUE INDEX consultations_video_room_id_key ON consultations(video_room_id);
CREATE INDEX consultations_video_room_expires_at_idx ON consultations(video_room_expires_at);
ALTER TABLE payments ADD COLUMN verified_at timestamptz(6);
CREATE TABLE video_admissions (
 digest char(64) PRIMARY KEY,
 consultation_id uuid NOT NULL REFERENCES consultations(id) ON DELETE CASCADE ON UPDATE CASCADE,
 participant_id uuid NOT NULL,
 room_sid varchar(120) NOT NULL,
 expires_at timestamptz(6) NOT NULL
);
CREATE INDEX video_admissions_expires_at_idx ON video_admissions(expires_at);
COMMIT;
