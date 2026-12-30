CREATE TABLE google_integrations (
  service TEXT PRIMARY KEY CHECK (service IN ('search_console', 'ga4', 'adsense', 'ad_manager')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  connection_revision INTEGER NOT NULL DEFAULT 0,
  last_sync_at TIMESTAMPTZ,
  last_verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO google_integrations (service) VALUES ('search_console'), ('ga4'), ('adsense'), ('ad_manager');

CREATE TABLE google_oauth_attempts (
  state_digest TEXT PRIMARY KEY,
  service TEXT NOT NULL REFERENCES google_integrations(service) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connection_revision INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX google_oauth_attempts_expiry ON google_oauth_attempts (expires_at);
CREATE INDEX google_oauth_attempts_service ON google_oauth_attempts (service);

CREATE TABLE google_oauth_connections (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service TEXT NOT NULL UNIQUE REFERENCES google_integrations(service) ON DELETE CASCADE,
  google_account_id TEXT NOT NULL,
  email TEXT NOT NULL,
  encrypted_refresh_token TEXT,
  access_token_expires_at TIMESTAMPTZ,
  refresh_token_expires_at TIMESTAMPTZ,
  granted_scopes TEXT[] NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_token_refresh_at TIMESTAMPTZ,
  disconnected_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('connected', 'disconnected', 'reauthorization_required')),
  UNIQUE (service, id),
  CHECK ((status = 'connected') = (encrypted_refresh_token IS NOT NULL))
);
CREATE INDEX google_oauth_connections_subject ON google_oauth_connections (google_account_id) WHERE status = 'connected';

CREATE TABLE google_search_console_properties (
  service TEXT PRIMARY KEY DEFAULT 'search_console' CHECK (service = 'search_console'),
  connection_id INTEGER NOT NULL,
  property_url TEXT NOT NULL,
  property_type TEXT NOT NULL CHECK (property_type IN ('domain', 'url_prefix')),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified', 'unverified')),
  permission_level TEXT NOT NULL,
  FOREIGN KEY (service, connection_id) REFERENCES google_oauth_connections(service, id) ON DELETE CASCADE
);

CREATE TABLE google_analytics_properties (
  service TEXT PRIMARY KEY DEFAULT 'ga4' CHECK (service = 'ga4'),
  connection_id INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  property_id TEXT NOT NULL,
  data_stream_id TEXT NOT NULL,
  measurement_id TEXT NOT NULL CHECK (measurement_id ~ '^G-[A-Z0-9]{5,20}$'),
  stream_url TEXT NOT NULL,
  FOREIGN KEY (service, connection_id) REFERENCES google_oauth_connections(service, id) ON DELETE CASCADE
);

CREATE TABLE google_adsense_accounts (
  service TEXT PRIMARY KEY DEFAULT 'adsense' CHECK (service = 'adsense'),
  connection_id INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  publisher_id TEXT NOT NULL CHECK (publisher_id ~ '^ca-pub-[0-9]{16}$'),
  website_domain TEXT NOT NULL,
  website_state TEXT NOT NULL,
  FOREIGN KEY (service, connection_id) REFERENCES google_oauth_connections(service, id) ON DELETE CASCADE
);

CREATE TABLE google_ad_manager_accounts (
  service TEXT PRIMARY KEY DEFAULT 'ad_manager' CHECK (service = 'ad_manager'),
  connection_id INTEGER NOT NULL,
  network_code TEXT NOT NULL CHECK (network_code ~ '^[0-9]{1,20}$'),
  display_name TEXT NOT NULL,
  FOREIGN KEY (service, connection_id) REFERENCES google_oauth_connections(service, id) ON DELETE CASCADE
);

CREATE TABLE google_integration_settings (
  service TEXT PRIMARY KEY,
  connection_id INTEGER NOT NULL,
  preferences JSONB NOT NULL CHECK (jsonb_typeof(preferences) = 'object'),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (service, connection_id) REFERENCES google_oauth_connections(service, id) ON DELETE CASCADE
);

CREATE TABLE google_ad_placements (
  service TEXT NOT NULL CHECK (service IN ('adsense', 'ad_manager')),
  connection_id INTEGER NOT NULL,
  position TEXT NOT NULL CHECK (position IN ('sidebar', 'article_end', 'footer')),
  unit_id TEXT NOT NULL,
  unit_path TEXT,
  width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 1600),
  height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 1000),
  PRIMARY KEY (service, position),
  FOREIGN KEY (service, connection_id) REFERENCES google_oauth_connections(service, id) ON DELETE CASCADE,
  CHECK ((service = 'ad_manager') = (unit_path IS NOT NULL))
);

CREATE TABLE google_sync_history (
  id BIGSERIAL PRIMARY KEY,
  service TEXT NOT NULL REFERENCES google_integrations(service) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  operation TEXT NOT NULL CHECK (operation IN ('discover', 'verify', 'configure')),
  result TEXT NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX google_sync_history_service_time ON google_sync_history (service, finished_at DESC);

CREATE TABLE google_integration_logs (
  id BIGSERIAL PRIMARY KEY,
  service TEXT NOT NULL REFERENCES google_integrations(service) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX google_integration_logs_service_time ON google_integration_logs (service, created_at DESC);

REVOKE ALL ON google_integrations, google_oauth_attempts, google_oauth_connections,
  google_search_console_properties, google_analytics_properties, google_adsense_accounts,
  google_ad_manager_accounts, google_integration_settings, google_ad_placements,
  google_sync_history, google_integration_logs FROM PUBLIC;
