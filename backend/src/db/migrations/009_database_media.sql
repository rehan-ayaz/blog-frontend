CREATE TABLE IF NOT EXISTS media_file_contents (
  id UUID PRIMARY KEY,
  media_id INTEGER UNIQUE NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  mime_type VARCHAR(100) NOT NULL,
  content BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760)
);
CREATE TABLE IF NOT EXISTS media_upload_sessions (
  id UUID PRIMARY KEY,
  owner_id TEXT NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  expected_size INTEGER NOT NULL CHECK (expected_size BETWEEN 1 AND 10485760),
  details JSONB NOT NULL,
  content BYTEA NOT NULL DEFAULT ''::bytea,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '1 hour'
);
CREATE INDEX IF NOT EXISTS media_upload_sessions_expiry_idx ON media_upload_sessions(expires_at);
