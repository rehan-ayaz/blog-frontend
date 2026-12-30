-- Keep original audit events immutable. Archive markers are reversible.
CREATE TABLE IF NOT EXISTS audit_log_archives (
  audit_log_id INTEGER PRIMARY KEY REFERENCES audit_logs(id) ON DELETE CASCADE,
  archived_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_archives_archived_at
  ON audit_log_archives(archived_at DESC);
