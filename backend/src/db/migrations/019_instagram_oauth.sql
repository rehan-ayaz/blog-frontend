CREATE TABLE instagram_oauth_attempt (
  id smallint PRIMARY KEY CHECK (id = 1),
  state_hash text NOT NULL CHECK (length(state_hash) = 64),
  browser_hash text NOT NULL CHECK (length(browser_hash) = 64),
  actor_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  claimed boolean NOT NULL DEFAULT false
);

ALTER TABLE instagram_oauth_attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON instagram_oauth_attempt FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON instagram_oauth_attempt FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON instagram_oauth_attempt FROM authenticated';
  END IF;
END;
$$;
