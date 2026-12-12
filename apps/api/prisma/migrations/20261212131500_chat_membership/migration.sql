BEGIN;
LOCK TABLE conversations, messages IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM messages m JOIN conversations t ON t.id = m.conversation_id
    WHERE m.sender_id NOT IN (t.patient_id, t.doctor_id)
  ) THEN
    RAISE EXCEPTION 'Review historical chat membership before enabling the constraint';
  END IF;
END;
$$;

-- A PostgreSQL CHECK cannot read the parent row. Protect direct writes as well as ORM writes.
CREATE FUNCTION check_chat_sender() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM conversations WHERE id = NEW.conversation_id
    AND NEW.sender_id IN (patient_id, doctor_id)
  ) THEN
    RAISE EXCEPTION 'Invalid message participant' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER messages_check_participant BEFORE INSERT OR UPDATE OF conversation_id, sender_id
ON messages FOR EACH ROW EXECUTE FUNCTION check_chat_sender();

-- A new care relationship uses its own pair. Reassigning a thread would disclose its history.
CREATE FUNCTION preserve_chat_pair() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.patient_id, OLD.doctor_id) IS DISTINCT FROM (NEW.patient_id, NEW.doctor_id) THEN
    RAISE EXCEPTION 'Conversation participants are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER conversations_preserve_pair BEFORE UPDATE OF patient_id, doctor_id
ON conversations FOR EACH ROW EXECUTE FUNCTION preserve_chat_pair();
COMMIT;
