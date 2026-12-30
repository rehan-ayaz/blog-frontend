CREATE TABLE cms_api_keys (
  id uuid PRIMARY KEY,
  secret_hash char(64) NOT NULL,
  name varchar(100) NOT NULL,
  description varchar(500) NOT NULL DEFAULT '',
  permissions text[] NOT NULL CHECK (cardinality(permissions) BETWEEN 1 AND 11),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  rate_window timestamptz,
  rate_count integer NOT NULL DEFAULT 0
);
CREATE TABLE cms_api_idempotency (
  key_id uuid NOT NULL REFERENCES cms_api_keys(id) ON DELETE CASCADE,
  request_key char(64) NOT NULL,
  body_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  response jsonb,
  PRIMARY KEY (key_id, request_key)
);
CREATE INDEX cms_api_idempotency_created_at_idx ON cms_api_idempotency (created_at);
CREATE INDEX audit_logs_cms_api_recent_idx ON audit_logs (id DESC) WHERE entity_type = 'cms_api_key';
