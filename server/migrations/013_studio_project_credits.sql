-- UP
-- Attribution does not grant project membership, disclosure, editing or file access.
CREATE TABLE project_credits (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid REFERENCES studio_sessions(id) ON DELETE SET NULL,
  credited_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_credits_user ON project_credits (user_id);

-- A guest may leave before the host saves the room. Retain the evidence on the
-- draft, but don't award the public credit until the owner actually commits it.
ALTER TABLE studio_sessions ADD COLUMN guest_contributed boolean NOT NULL DEFAULT false;

-- DOWN
ALTER TABLE studio_sessions DROP COLUMN guest_contributed;
DROP TABLE project_credits;
