-- UP
-- Latest transport position only. The project document and version are unchanged.
ALTER TABLE studio_sessions ADD COLUMN playback jsonb;

-- DOWN
ALTER TABLE studio_sessions DROP COLUMN playback;
