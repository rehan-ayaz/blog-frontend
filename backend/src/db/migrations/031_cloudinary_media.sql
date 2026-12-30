-- Additive only; existing URLs, bytes, and media metadata remain unchanged.
CREATE TABLE IF NOT EXISTS cf_cloudinary_settings (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  cloud_name VARCHAR(128) NOT NULL,
  credentials_encrypted TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  tested_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE media ADD COLUMN IF NOT EXISTS cloudinary_url TEXT;
ALTER TABLE media ADD COLUMN IF NOT EXISTS cloudinary_public_id TEXT;
ALTER TABLE media ADD COLUMN IF NOT EXISTS cloudinary_cloud_name TEXT;
ALTER TABLE media ADD COLUMN IF NOT EXISTS cloudinary_asset_id TEXT;
ALTER TABLE media ADD COLUMN IF NOT EXISTS cloudinary_version BIGINT;
ALTER TABLE media ADD COLUMN IF NOT EXISTS cloudinary_verified_at TIMESTAMPTZ;
ALTER TABLE media ADD COLUMN IF NOT EXISTS cloudinary_sha256 TEXT;
CREATE INDEX IF NOT EXISTS media_cloudinary_lookup_idx ON media(cloudinary_cloud_name, cloudinary_public_id);
CREATE TABLE IF NOT EXISTS cf_cloudinary_migration_jobs (
  id UUID PRIMARY KEY,
  cloud_name VARCHAR(128) NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- No FK to media: backups must survive subsequent edits or intentional removals.
CREATE TABLE IF NOT EXISTS cf_cloudinary_migration_items (
  job_id UUID NOT NULL REFERENCES cf_cloudinary_migration_jobs(id) ON DELETE RESTRICT,
  media_id INTEGER NOT NULL,
  source_url TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','succeeded','failed','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  last_attempt_at TIMESTAMPTZ,
  backup_bytes BYTEA CHECK (backup_bytes IS NULL OR octet_length(backup_bytes) BETWEEN 1 AND 10485760),
  backup_mime TEXT,
  backup_metadata JSONB,
  backup_sha256 TEXT,
  PRIMARY KEY(job_id, media_id)
);
CREATE INDEX IF NOT EXISTS cf_cloudinary_migration_queue_idx ON cf_cloudinary_migration_items(job_id, state, media_id);

