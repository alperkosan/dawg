-- UP
-- Message numbers are local to one room; a client UUID is scoped to its author.
CREATE TABLE studio_messages (
  session_id uuid NOT NULL REFERENCES studio_sessions(id) ON DELETE CASCADE,
  id integer NOT NULL CHECK (id > 0),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (session_id, id),
  UNIQUE (session_id, user_id, client_id)
);
CREATE INDEX studio_messages_sender ON studio_messages (session_id, user_id, created_at DESC);

-- DOWN
DROP TABLE studio_messages;
