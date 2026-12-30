ALTER TABLE subscribers ADD COLUMN IF NOT EXISTS newsletter_consent_at timestamptz;
CREATE TABLE IF NOT EXISTS newsletter_campaign_jobs (
 id uuid PRIMARY KEY,
 campaign_id integer NOT NULL REFERENCES newsletter_campaigns(id) ON DELETE CASCADE,
 subscriber_id integer REFERENCES subscribers(id) ON DELETE SET NULL,
 is_test boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','deferred','accepted','failed','review','skipped')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 4),
 provider varchar(64), provider_message_id varchar(255),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 lease_expires_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_campaign_jobs_bulk_unique ON newsletter_campaign_jobs(campaign_id,subscriber_id) WHERE NOT is_test;
CREATE INDEX IF NOT EXISTS newsletter_campaign_jobs_due_idx ON newsletter_campaign_jobs(next_attempt_at,created_at) WHERE status IN ('queued','deferred');
CREATE INDEX IF NOT EXISTS newsletter_campaign_jobs_campaign_idx ON newsletter_campaign_jobs(campaign_id,is_test,status);
ALTER TABLE newsletter_campaign_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON newsletter_campaign_jobs FROM PUBLIC;
DO $$ DECLARE restricted_role text; BEGIN
 FOREACH restricted_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF to_regrole(restricted_role) IS NOT NULL AND restricted_role<>current_user THEN
   EXECUTE format('REVOKE ALL ON TABLE newsletter_campaign_jobs FROM %I',restricted_role);
  END IF;
 END LOOP;
END $$;
