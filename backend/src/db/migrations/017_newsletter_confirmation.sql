CREATE TABLE cms_newsletter_confirmations (
  email_key char(64) PRIMARY KEY,
  token_hash char(64) NOT NULL UNIQUE,
  payload text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cms_newsletter_confirmations_expiry_idx ON cms_newsletter_confirmations (expires_at);
ALTER TABLE cms_newsletter_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE cms_newsletter_confirmations FROM PUBLIC;
DO $$
DECLARE untrusted text;
BEGIN
  FOREACH untrusted IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF to_regrole(untrusted) IS NOT NULL AND untrusted <> current_user THEN
      EXECUTE format('REVOKE ALL ON TABLE cms_newsletter_confirmations FROM %I',untrusted);
    END IF;
  END LOOP;
END $$;
