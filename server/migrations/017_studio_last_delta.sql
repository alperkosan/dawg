-- UP
-- One transient revision for a listener already holding the exact base.
-- No history, and no payload survives room closure.
ALTER TABLE studio_sessions ADD COLUMN last_delta jsonb;

-- DOWN
ALTER TABLE studio_sessions DROP COLUMN last_delta;
