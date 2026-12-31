-- UP
-- The pieces of a project that is too large for one request, until the save joins them.
-- A save must not depend on the file storage, only on the database it is written to.
CREATE TABLE project_pieces (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  upload_id uuid NOT NULL,
  piece integer NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, upload_id, piece)
);
CREATE INDEX project_pieces_created_at ON project_pieces(created_at);

-- DOWN
DROP TABLE project_pieces;
