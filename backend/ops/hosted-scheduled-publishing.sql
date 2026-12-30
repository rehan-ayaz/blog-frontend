-- Hosted ContentFlow publisher. No live job is registered by this file.
-- The database role running the private function must already be authorized to publish posts.
CREATE SCHEMA IF NOT EXISTS contentflow_jobs;
REVOKE ALL ON SCHEMA contentflow_jobs FROM PUBLIC;

CREATE TABLE IF NOT EXISTS contentflow_jobs.publisher_state (
  singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  revision bigint NOT NULL DEFAULT 0,
  last_published_at timestamptz
);
REVOKE ALL ON TABLE contentflow_jobs.publisher_state FROM PUBLIC;

INSERT INTO contentflow_jobs.publisher_state(singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION contentflow_jobs.publish_due_posts(
  eligible_from timestamptz,
  only_post_id integer DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $body$
DECLARE
  published_count integer;
  run_at timestamptz := statement_timestamp();
BEGIN
  IF eligible_from IS NULL THEN
    RAISE EXCEPTION 'A scheduling cutover timestamp is required';
  END IF;
  WITH due AS (
    SELECT id
    FROM public.posts
    WHERE status = 'scheduled'
      AND published_at >= eligible_from
      AND published_at <= run_at
      AND (only_post_id IS NULL OR id = only_post_id)
    ORDER BY published_at, id
    LIMIT 50
    FOR UPDATE SKIP LOCKED
  ), published AS (
    UPDATE public.posts p
    SET status = 'published', updated_at = run_at
    FROM due
    WHERE p.id = due.id AND p.status = 'scheduled'
    RETURNING p.id, p.published_at
  )
  INSERT INTO public.audit_logs(action, entity_type, entity_id, details)
  SELECT 'post.scheduled_publish', 'post', id::text,
    jsonb_build_object('scheduled_for', published_at, 'published_at', run_at, 'source', 'database_scheduler')
  FROM published;

  GET DIAGNOSTICS published_count = ROW_COUNT;
  IF published_count > 0 THEN
    UPDATE contentflow_jobs.publisher_state
    SET revision = revision + 1, last_published_at = run_at
    WHERE singleton;
  END IF;
  RETURN published_count;
END;
$body$;

REVOKE ALL ON FUNCTION contentflow_jobs.publish_due_posts(timestamptz, integer) FROM PUBLIC;
