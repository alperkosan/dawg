-- UP
-- A gateway re-reads authorized state. Only the room ID leaves this transaction,
-- never the draft, message body, playback position or caller's identity.
CREATE FUNCTION notify_studio_room_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  room_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'studio_messages' THEN
    room_id := NEW.session_id;
  ELSIF TG_OP = 'DELETE' THEN
    room_id := OLD.id;
  ELSE
    room_id := NEW.id;
  END IF;
  PERFORM pg_notify('dawg_studio_rooms', room_id::text);
  RETURN NULL;
END;
$$;

-- PostgreSQL delivers NOTIFY on commit and coalesces repeated IDs from one
-- transaction. Cursor traffic uses studio_views and deliberately has no trigger.
CREATE TRIGGER studio_room_changed
  AFTER INSERT OR UPDATE OR DELETE ON studio_sessions
  FOR EACH ROW EXECUTE FUNCTION notify_studio_room_change();

-- Posting a message only locks the session. Its messageId is computed on read.
CREATE TRIGGER studio_message_added
  AFTER INSERT ON studio_messages
  FOR EACH ROW EXECUTE FUNCTION notify_studio_room_change();

-- DOWN
DROP TRIGGER studio_message_added ON studio_messages;
DROP TRIGGER studio_room_changed ON studio_sessions;
DROP FUNCTION notify_studio_room_change();
