-- UP
-- Presence belongs to a browser connection. A second tab must not evict the first.
CREATE TABLE studio_presence (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, client_id)
);
CREATE INDEX studio_presence_seen ON studio_presence (seen_at);

-- Existing collaboration_requests already carries the sender, recipient and expiry.
-- Only a private project at the invited revision can be opened by this protocol.
ALTER TABLE collaboration_requests ADD COLUMN studio_version integer;
CREATE INDEX studio_pending_by_recipient ON collaboration_requests (to_user_id, expires_at)
  WHERE status = 'pending' AND studio_version IS NOT NULL;

-- One two-person room. Its draft is never the project's published or autosaved data.
CREATE TABLE studio_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_id uuid UNIQUE NOT NULL REFERENCES collaboration_requests(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guest_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pilot_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_by uuid,
  epoch integer NOT NULL DEFAULT 1,
  seq integer NOT NULL DEFAULT 0,
  base_version integer NOT NULL,
  draft jsonb,
  opened_at timestamptz NOT NULL DEFAULT NOW(),
  guest_left_at timestamptz,
  ended_at timestamptz,
  CHECK (guest_id <> owner_id),
  CHECK (pilot_id IN (owner_id, guest_id)),
  CHECK (requested_by IN (owner_id, guest_id) AND requested_by <> pilot_id),
  CHECK (guest_left_at IS NULL OR (pilot_id = owner_id AND requested_by IS NULL)),
  CHECK ((ended_at IS NULL) = (draft IS NOT NULL))
);
CREATE UNIQUE INDEX studio_one_project ON studio_sessions (project_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX studio_one_owner ON studio_sessions (owner_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX studio_one_guest ON studio_sessions (guest_id) WHERE ended_at IS NULL AND guest_left_at IS NULL;

-- Lease the row itself, serializing room creation with an ordinary project UPDATE.
-- Once a room commits, a pre-session tab must send a revision even after the lease ends.
ALTER TABLE projects
  ADD COLUMN studio_session_id uuid REFERENCES studio_sessions(id) ON DELETE SET NULL,
  ADD COLUMN studio_versioned boolean NOT NULL DEFAULT false;

-- DOWN
ALTER TABLE projects DROP COLUMN studio_session_id, DROP COLUMN studio_versioned;
DROP TABLE studio_sessions;
DROP INDEX studio_pending_by_recipient;
ALTER TABLE collaboration_requests DROP COLUMN studio_version;
DROP TABLE studio_presence;
