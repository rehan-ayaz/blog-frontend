-- Encrypted backup history is deliberately independent of restorable CMS tables.
CREATE TABLE IF NOT EXISTS cf_backup_history (
  id UUID PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('manual','imported','safety')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  archive BYTEA NOT NULL CHECK (octet_length(archive) BETWEEN 1 AND 104857600),
  size_bytes BIGINT NOT NULL CHECK (size_bytes = octet_length(archive)),
  manifest JSONB NOT NULL
);
REVOKE ALL ON cf_backup_history FROM PUBLIC;
CREATE INDEX IF NOT EXISTS cf_backup_history_created_idx ON cf_backup_history(created_at DESC);
CREATE TABLE IF NOT EXISTS cf_backup_imports (
  id UUID PRIMARY KEY,
  actor_id TEXT NOT NULL,
  expected_size INTEGER NOT NULL CHECK (expected_size BETWEEN 1 AND 104857600),
  archive BYTEA NOT NULL DEFAULT ''::bytea,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '1 hour',
  CHECK (octet_length(archive) <= expected_size)
);
REVOKE ALL ON cf_backup_imports FROM PUBLIC;
ALTER TABLE cf_backup_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE cf_backup_imports ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE restricted_role text;
BEGIN
  FOREACH restricted_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=restricted_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE cf_backup_history, cf_backup_imports FROM %I', restricted_role);
    END IF;
  END LOOP;
END $$;
