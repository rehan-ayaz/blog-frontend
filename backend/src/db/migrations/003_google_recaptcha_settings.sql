CREATE TABLE google_recaptcha_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  site_key TEXT NOT NULL DEFAULT '',
  minimum_score DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (minimum_score BETWEEN 0.1 AND 1),
  forms TEXT[] NOT NULL DEFAULT ARRAY['contact', 'comment', 'newsletter'],
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (forms <@ ARRAY['contact', 'comment', 'newsletter']::TEXT[]),
  CHECK (site_key = '' OR site_key ~ '^[A-Za-z0-9_-]{25,128}$'),
  CHECK (NOT enabled OR (site_key <> '' AND cardinality(forms) > 0))
);

INSERT INTO google_recaptcha_settings DEFAULT VALUES;
REVOKE ALL ON google_recaptcha_settings FROM PUBLIC;
