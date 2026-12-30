-- Site email is deliberately isolated from Supabase's public PostgREST roles.
CREATE TABLE site_email_outbox (
  id uuid PRIMARY KEY,
  form_notification_id integer UNIQUE REFERENCES form_notification_logs(id) ON DELETE CASCADE,
  submission_id integer REFERENCES form_submissions(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('form_admin', 'form_reply', 'legacy_contact', 'newsletter_confirm')),
  payload text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','sending','deferred','accepted','delivered','bounced','failed','review','disabled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_expires_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  provider text CHECK (length(provider) <= 64),
  provider_message_id text CHECK (length(provider_message_id) <= 255),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_email_outbox_due_idx ON site_email_outbox (next_attempt_at, created_at)
  WHERE status IN ('queued','deferred');
CREATE INDEX site_email_outbox_lease_idx ON site_email_outbox (lease_expires_at)
  WHERE status = 'sending';
CREATE INDEX site_email_outbox_history_idx ON site_email_outbox (created_at DESC);
CREATE INDEX site_email_outbox_submission_idx ON site_email_outbox (submission_id) WHERE submission_id IS NOT NULL;
CREATE INDEX site_email_outbox_provider_idx ON site_email_outbox (provider, provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE TABLE site_email_reply_limits (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE INDEX site_email_reply_limits_expiry_idx ON site_email_reply_limits (expires_at);

ALTER TABLE site_email_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_email_reply_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE site_email_outbox, site_email_reply_limits FROM PUBLIC;
DO $$
DECLARE restricted_role text;
BEGIN
  FOREACH restricted_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=restricted_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE site_email_outbox, site_email_reply_limits FROM %I', restricted_role);
    END IF;
  END LOOP;
END $$;
