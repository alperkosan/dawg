-- UP
-- How large the contents of a project are, as JSON. Written with every save, so that a list can tell
-- how close a project is to the limit without reading it. Older projects are measured when they are listed.
ALTER TABLE projects ADD COLUMN data_bytes integer;

-- DOWN
ALTER TABLE projects DROP COLUMN data_bytes;
