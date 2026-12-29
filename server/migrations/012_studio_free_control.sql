-- UP
-- The moderator may enable automatic handoff. There is still exactly one writer.
ALTER TABLE studio_sessions ADD COLUMN free_control boolean NOT NULL DEFAULT false;

-- DOWN
ALTER TABLE studio_sessions DROP COLUMN free_control;
