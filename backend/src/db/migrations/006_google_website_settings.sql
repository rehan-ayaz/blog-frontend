ALTER TABLE google_integrations ADD COLUMN website_settings JSONB,
  ADD COLUMN website_updated_at TIMESTAMPTZ,
  ADD COLUMN website_check JSONB,
  ADD CONSTRAINT google_website_settings_object CHECK (jsonb_typeof(website_settings) = 'object');

ALTER TABLE google_recaptcha_settings ADD COLUMN version TEXT NOT NULL DEFAULT 'enterprise'
  CHECK (version IN ('enterprise', 'v2_checkbox', 'v2_invisible', 'v3')),
  ADD COLUMN encrypted_secret TEXT,
  ADD COLUMN failure_action TEXT NOT NULL DEFAULT 'retry' CHECK (failure_action IN ('retry','reject'));
ALTER TABLE google_recaptcha_settings DROP CONSTRAINT IF EXISTS google_recaptcha_settings_forms_check;
ALTER TABLE google_recaptcha_settings ADD CONSTRAINT google_recaptcha_supported_forms
  CHECK (forms <@ ARRAY['contact','comment','newsletter','login','signup']::TEXT[]);
