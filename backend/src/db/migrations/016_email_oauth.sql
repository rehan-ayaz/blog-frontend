CREATE TABLE IF NOT EXISTS cms_email_oauth_connections (
  provider varchar(16) PRIMARY KEY CHECK (provider IN ('gmail', 'outlook')),
  revision uuid NOT NULL,
  config_hash char(64) NOT NULL,
  credential text NOT NULL,
  connected_by integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cms_email_oauth_states (
  provider varchar(16) NOT NULL CHECK (provider IN ('gmail', 'outlook')),
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state_hash char(64) NOT NULL,
  browser_hash char(64) NOT NULL,
  config_hash char(64) NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (provider, user_id)
);
ALTER TABLE cms_email_oauth_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms_email_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE cms_email_oauth_connections, cms_email_oauth_states FROM PUBLIC;
DO $$
DECLARE untrusted text;
BEGIN
  FOREACH untrusted IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF to_regrole(untrusted) IS NOT NULL AND untrusted <> current_user THEN
      EXECUTE format('REVOKE ALL ON TABLE cms_email_oauth_connections, cms_email_oauth_states FROM %I',untrusted);
    END IF;
  END LOOP;
END $$;
