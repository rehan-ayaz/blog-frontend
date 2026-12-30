-- Additive upload ownership and verified private attachments. Existing media is not deleted or rewritten.
ALTER TABLE media_file_contents ADD COLUMN IF NOT EXISTS owner_id TEXT;
ALTER TABLE media_file_contents ADD COLUMN IF NOT EXISTS scan_verified_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS media_file_contents_owner_idx ON media_file_contents(owner_id);
CREATE INDEX IF NOT EXISTS media_upload_sessions_owner_idx ON media_upload_sessions(owner_id, expires_at);

CREATE TABLE IF NOT EXISTS form_private_uploads (
  id UUID PRIMARY KEY,
  owner_hash VARCHAR(64) NOT NULL,
  scope VARCHAR(400) NOT NULL,
  file_name VARCHAR(200) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  content BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760),
  scan_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '24 hours',
  submission_id INTEGER REFERENCES form_submissions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS form_private_uploads_owner_idx ON form_private_uploads(owner_hash);
CREATE INDEX IF NOT EXISTS form_private_uploads_pending_expiry_idx ON form_private_uploads(expires_at) WHERE submission_id IS NULL;
REVOKE ALL ON form_private_uploads FROM PUBLIC;
