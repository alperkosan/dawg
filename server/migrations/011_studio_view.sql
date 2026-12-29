-- UP
-- A short-lived upgrade credential, never a general API token.
CREATE TABLE studio_socket_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES studio_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 seconds'
);
CREATE INDEX studio_ticket_expires ON studio_socket_tickets (expires_at);

-- Latest view only for HTTP-only deployments. This is not musical state.
CREATE TABLE studio_views (
  session_id uuid PRIMARY KEY REFERENCES studio_sessions(id) ON DELETE CASCADE,
  epoch integer NOT NULL,
  frame jsonb NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
-- DOWN
DROP TABLE studio_views;
DROP TABLE studio_socket_tickets;
