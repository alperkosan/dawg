-- UP
-- Playlists for the media panel

CREATE TABLE IF NOT EXISTS playlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_playlists_user_id ON playlists(user_id);

CREATE TABLE IF NOT EXISTS playlist_projects (
  playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (playlist_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_playlist_projects_project_id ON playlist_projects(project_id);

-- DOWN
DROP TABLE IF EXISTS playlist_projects;
DROP TABLE IF EXISTS playlists;
