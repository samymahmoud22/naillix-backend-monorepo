BEGIN;
LOCK TABLE conversations, messages IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE conversations ADD COLUMN last_sequence INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN sequence INTEGER, ADD COLUMN client_message_id UUID,
 ADD COLUMN request_digest CHAR(64), ADD COLUMN delivered_at TIMESTAMPTZ(6), ADD COLUMN read_at TIMESTAMPTZ(6);
WITH numbered AS (SELECT id, row_number() OVER (PARTITION BY conversation_id ORDER BY created_at,id) AS n FROM messages)
 UPDATE messages m SET sequence=n FROM numbered WHERE numbered.id=m.id;
UPDATE conversations c SET last_sequence=t.n FROM
 (SELECT conversation_id,max(sequence) AS n FROM messages GROUP BY conversation_id) t WHERE t.conversation_id=c.id;
ALTER TABLE messages ALTER COLUMN sequence SET NOT NULL,
 ADD CHECK (sequence > 0), ADD CHECK ((client_message_id IS NULL) = (request_digest IS NULL));
CREATE UNIQUE INDEX messages_conversation_id_sequence_key ON messages(conversation_id,sequence);
CREATE UNIQUE INDEX messages_conversation_id_sender_id_client_message_id_key ON messages(conversation_id,sender_id,client_message_id);
CREATE TABLE chat_uploads(object_key TEXT PRIMARY KEY, expires_at TIMESTAMPTZ(6) NOT NULL);
CREATE INDEX chat_uploads_expires_at_idx ON chat_uploads(expires_at);
CREATE TABLE chat_events(message_id UUID REFERENCES messages(id) ON DELETE CASCADE NOT NULL,
 kind VARCHAR(32) NOT NULL, recipient_id UUID NOT NULL, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(message_id,kind));
CREATE INDEX chat_events_created_at_idx ON chat_events(created_at);
COMMIT;
