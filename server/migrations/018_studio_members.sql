-- UP
-- Retain the opening invitation and first guest for history only. Neither
-- account deletion nor invitation cleanup may destroy another user's draft.
ALTER TABLE studio_sessions
  ADD COLUMN roster_version integer NOT NULL DEFAULT 1,
  ALTER COLUMN guest_id DROP NOT NULL,
  ALTER COLUMN invite_id DROP NOT NULL,
  DROP CONSTRAINT studio_sessions_guest_id_fkey,
  DROP CONSTRAINT studio_sessions_invite_id_fkey,
  DROP CONSTRAINT studio_sessions_pilot_id_fkey,
  ADD FOREIGN KEY (guest_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD FOREIGN KEY (invite_id) REFERENCES collaboration_requests(id) ON DELETE SET NULL,
  ADD FOREIGN KEY (pilot_id) REFERENCES users(id);

-- Migration 010 left these three two-person checks unnamed.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='studio_sessions'::regclass
    AND contype='c' AND pg_get_constraintdef(oid) LIKE '%pilot_id%'
  LOOP
    EXECUTE format('ALTER TABLE studio_sessions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE studio_sessions ADD CONSTRAINT studio_distinct_request CHECK (requested_by <> pilot_id);
DROP INDEX studio_one_guest;

ALTER TABLE collaboration_requests
  ADD COLUMN studio_role text CHECK (studio_role IN ('editor', 'listener')),
  ADD COLUMN studio_session_id uuid REFERENCES studio_sessions(id) ON DELETE CASCADE;
UPDATE collaboration_requests SET studio_role='editor' WHERE studio_version IS NOT NULL;
CREATE INDEX studio_invites_by_room ON collaboration_requests(studio_session_id)
  WHERE studio_session_id IS NOT NULL;

CREATE TABLE studio_session_members (
  session_id uuid NOT NULL REFERENCES studio_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','editor','listener')),
  invite_id uuid UNIQUE REFERENCES collaboration_requests(id) ON DELETE SET NULL,
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  joined_after_message_id integer NOT NULL DEFAULT 0 CHECK (joined_after_message_id >= 0),
  left_at timestamptz,
  contributed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (session_id, user_id)
);
CREATE UNIQUE INDEX studio_one_active_membership ON studio_session_members(user_id) WHERE left_at IS NULL;
CREATE UNIQUE INDEX studio_one_room_owner ON studio_session_members(session_id) WHERE role='owner';
CREATE INDEX studio_active_roster ON studio_session_members(session_id) WHERE left_at IS NULL;

INSERT INTO studio_session_members(session_id,user_id,role,joined_at,left_at)
SELECT id,owner_id,'owner',opened_at,ended_at FROM studio_sessions;
INSERT INTO studio_session_members(session_id,user_id,role,joined_at,left_at,invite_id,contributed)
SELECT id,guest_id,'editor',opened_at,COALESCE(guest_left_at,ended_at),invite_id,guest_contributed
FROM studio_sessions;

-- Account deletion bypasses the API. Restore control before deleting a pilot,
-- also notifying connected peers for a departing non-pilot.
CREATE FUNCTION studio_before_user_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE studio_sessions s SET
    roster_version=roster_version+1,
    pilot_id=CASE WHEN pilot_id=OLD.id THEN owner_id ELSE pilot_id END,
    requested_by=CASE WHEN OLD.id IN (pilot_id,requested_by) THEN NULL ELSE requested_by END,
    epoch=epoch+CASE WHEN pilot_id=OLD.id THEN 1 ELSE 0 END,
    playback=CASE WHEN pilot_id=OLD.id THEN NULL ELSE playback END,
    last_delta=CASE WHEN pilot_id=OLD.id THEN NULL ELSE last_delta END
  WHERE owner_id<>OLD.id AND (pilot_id=OLD.id OR requested_by=OLD.id OR EXISTS (
    SELECT 1 FROM studio_session_members m WHERE m.session_id=s.id AND m.user_id=OLD.id AND m.left_at IS NULL));
  RETURN OLD;
END $$;
CREATE TRIGGER studio_user_deleting BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION studio_before_user_delete();

-- DOWN
-- Downgrading an active listener to an editor would silently grant write access.
DO $$
BEGIN
  IF EXISTS (SELECT FROM studio_sessions WHERE guest_id IS NULL OR invite_id IS NULL)
    OR EXISTS (SELECT FROM studio_session_members m JOIN studio_sessions s ON s.id=m.session_id
      WHERE s.ended_at IS NULL AND (m.role='listener' OR m.user_id NOT IN (s.owner_id,s.guest_id)))
    OR EXISTS (SELECT FROM collaboration_requests WHERE status='pending' AND
      (studio_role='listener' OR studio_session_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Cannot represent room history or pending invitations in the two-person schema';
  END IF;
END $$;
DROP TRIGGER studio_user_deleting ON users;
DROP FUNCTION studio_before_user_delete();
DROP TABLE studio_session_members;
ALTER TABLE collaboration_requests DROP COLUMN studio_role, DROP COLUMN studio_session_id;
UPDATE studio_sessions SET pilot_id=owner_id, requested_by=NULL WHERE ended_at IS NOT NULL;
ALTER TABLE studio_sessions
  DROP COLUMN roster_version,
  DROP CONSTRAINT studio_distinct_request,
  DROP CONSTRAINT studio_sessions_guest_id_fkey,
  DROP CONSTRAINT studio_sessions_invite_id_fkey,
  DROP CONSTRAINT studio_sessions_pilot_id_fkey,
  ALTER COLUMN guest_id SET NOT NULL,
  ALTER COLUMN invite_id SET NOT NULL,
  ADD FOREIGN KEY (guest_id) REFERENCES users(id) ON DELETE CASCADE,
  ADD FOREIGN KEY (invite_id) REFERENCES collaboration_requests(id) ON DELETE CASCADE,
  ADD FOREIGN KEY (pilot_id) REFERENCES users(id) ON DELETE CASCADE,
  ADD CHECK (pilot_id IN (owner_id, guest_id)),
  ADD CHECK (requested_by IN (owner_id, guest_id) AND requested_by <> pilot_id),
  ADD CHECK (guest_left_at IS NULL OR (pilot_id = owner_id AND requested_by IS NULL));
CREATE UNIQUE INDEX studio_one_guest ON studio_sessions (guest_id) WHERE ended_at IS NULL AND guest_left_at IS NULL;
