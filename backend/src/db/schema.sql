CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  username VARCHAR(64),
  password_hash TEXT NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'editor',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  avatar_url TEXT NOT NULL DEFAULT '/images/other/avatar-lg.png',
  bio TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tags (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS posts (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  slug VARCHAR(255) NOT NULL UNIQUE,
  excerpt TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  featured_image TEXT NOT NULL DEFAULT '/images/posts/featured-lg.jpg',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'draft',
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_editors_pick BOOLEAN NOT NULL DEFAULT FALSE,
  is_trending BOOLEAN NOT NULL DEFAULT FALSE,
  post_format VARCHAR(32) NOT NULL DEFAULT 'standard',
  reading_time INTEGER NOT NULL DEFAULT 4,
  meta_title VARCHAR(255) NOT NULL DEFAULT '',
  meta_description TEXT NOT NULL DEFAULT '',
  canonical_url TEXT NOT NULL DEFAULT '',
  faqs JSONB NOT NULL DEFAULT '[]'::jsonb,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_posts_slug ON posts(slug);
CREATE INDEX IF NOT EXISTS idx_posts_status_published_at ON posts(status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category_id ON posts(category_id);

CREATE TABLE IF NOT EXISTS post_tags (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, tag_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id SERIAL PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_name VARCHAR(120) NOT NULL,
  author_email VARCHAR(255) NOT NULL,
  content TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comments_post_status ON comments(post_id, status);

CREATE TABLE IF NOT EXISTS subscribers (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  group_name VARCHAR(100) NOT NULL DEFAULT 'General',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  type VARCHAR(32) NOT NULL DEFAULT 'image',
  folder VARCHAR(100) NOT NULL DEFAULT 'Uploads',
  size VARCHAR(32) NOT NULL DEFAULT '0 KB',
  url TEXT NOT NULL,
  alt_text VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  key VARCHAR(120) PRIMARY KEY,
  value JSONB NOT NULL,
  is_encrypted BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(64) NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64) NOT NULL DEFAULT '',
  security_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS pages (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  slug VARCHAR(255) NOT NULL UNIQUE,
  content_html TEXT NOT NULL DEFAULT '',
  featured_image TEXT NOT NULL DEFAULT '',
  meta_title VARCHAR(255) NOT NULL DEFAULT '',
  meta_description TEXT NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'published',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pages_slug ON pages(slug);

CREATE TABLE IF NOT EXISTS menus (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  location VARCHAR(64) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_menus_unique_location
  ON menus(location)
  WHERE location <> '' AND status = 'active';

CREATE TABLE IF NOT EXISTS menu_items (
  id SERIAL PRIMARY KEY,
  menu_id INTEGER NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES menu_items(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  content_type VARCHAR(32) NOT NULL DEFAULT 'custom',
  content_ref_id INTEGER,
  label VARCHAR(120) NOT NULL,
  original_title VARCHAR(255) NOT NULL DEFAULT '',
  url VARCHAR(500) NOT NULL,
  title_attr VARCHAR(255) NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  target VARCHAR(16) NOT NULL DEFAULT '_self',
  rel VARCHAR(120) NOT NULL DEFAULT '',
  external_indicator BOOLEAN NOT NULL DEFAULT FALSE,
  css_class VARCHAR(255) NOT NULL DEFAULT '',
  icon VARCHAR(64) NOT NULL DEFAULT '',
  icon_position VARCHAR(16) NOT NULL DEFAULT 'left',
  show_dropdown_indicator BOOLEAN NOT NULL DEFAULT TRUE,
  badge_text VARCHAR(40) NOT NULL DEFAULT '',
  badge_style VARCHAR(32) NOT NULL DEFAULT 'primary',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  vis_desktop BOOLEAN NOT NULL DEFAULT TRUE,
  vis_tablet BOOLEAN NOT NULL DEFAULT TRUE,
  vis_mobile BOOLEAN NOT NULL DEFAULT TRUE,
  custom_attrs JSONB NOT NULL DEFAULT '{}'::jsonb,
  mega_menu BOOLEAN NOT NULL DEFAULT FALSE,
  mega_columns INTEGER NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_menu_items_menu_order ON menu_items(menu_id, sort_order);

-- Advanced Forms Builder
CREATE TABLE IF NOT EXISTS forms (
  id SERIAL PRIMARY KEY,
  form_uid VARCHAR(40) UNIQUE NOT NULL,
  name VARCHAR(255) NOT NULL,
  slug VARCHAR(255) UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  styling JSONB NOT NULL DEFAULT '{}'::jsonb,
  notifications JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS form_steps (
  id SERIAL PRIMARY KEY,
  form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  step_key VARCHAR(80) NOT NULL,
  title VARCHAR(255) NOT NULL DEFAULT 'Step 1',
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  conditions JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_form_steps_form_order ON form_steps(form_id, sort_order);

CREATE TABLE IF NOT EXISTS form_fields (
  id SERIAL PRIMARY KEY,
  form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  step_key VARCHAR(80) NOT NULL DEFAULT 'step-1',
  field_key VARCHAR(80) NOT NULL,
  type VARCHAR(40) NOT NULL,
  label VARCHAR(255) NOT NULL DEFAULT '',
  name VARCHAR(120) NOT NULL,
  placeholder VARCHAR(255) NOT NULL DEFAULT '',
  default_value TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  help_text TEXT NOT NULL DEFAULT '',
  required BOOLEAN NOT NULL DEFAULT FALSE,
  visible BOOLEAN NOT NULL DEFAULT TRUE,
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  readonly BOOLEAN NOT NULL DEFAULT FALSE,
  css_class VARCHAR(255) NOT NULL DEFAULT '',
  col_span INTEGER NOT NULL DEFAULT 12,
  alignment VARCHAR(20) NOT NULL DEFAULT 'left',
  sort_order INTEGER NOT NULL DEFAULT 0,
  validation JSONB NOT NULL DEFAULT '{}'::jsonb,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  style JSONB NOT NULL DEFAULT '{}'::jsonb,
  conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
  html_content TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_form_fields_form_order ON form_fields(form_id, sort_order);

CREATE TABLE IF NOT EXISTS form_submissions (
  id SERIAL PRIMARY KEY,
  form_id INTEGER REFERENCES forms(id) ON DELETE SET NULL,
  form_uid_snapshot VARCHAR(40) NOT NULL DEFAULT '',
  form_name_snapshot VARCHAR(255) NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'unread',
  ip_address VARCHAR(80) NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_form_submissions_form_created ON form_submissions(form_id, created_at DESC);

CREATE TABLE IF NOT EXISTS form_submission_files (
  id SERIAL PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES form_submissions(id) ON DELETE CASCADE,
  field_name VARCHAR(120) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  file_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS form_notification_logs (
  id SERIAL PRIMARY KEY,
  form_id INTEGER REFERENCES forms(id) ON DELETE SET NULL,
  submission_id INTEGER REFERENCES form_submissions(id) ON DELETE SET NULL,
  recipient VARCHAR(255) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'logged',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Phase 1 Core CMS Extensions (idempotent for existing tables)
ALTER TABLE posts ADD COLUMN IF NOT EXISTS views_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS show_toc BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS focus_keyword VARCHAR(160) NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS secondary_keywords TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS robots_meta VARCHAR(64) NOT NULL DEFAULT 'index,follow';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS og_title VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS og_description TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS og_image TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS twitter_card VARCHAR(40) NOT NULL DEFAULT 'summary_large_image';

ALTER TABLE pages ADD COLUMN IF NOT EXISTS template VARCHAR(40) NOT NULL DEFAULT 'default';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS focus_keyword VARCHAR(160) NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS secondary_keywords TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS robots_meta VARCHAR(64) NOT NULL DEFAULT 'index,follow';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS og_title VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS og_description TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS og_image TEXT NOT NULL DEFAULT '';

ALTER TABLE categories ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN IF NOT EXISTS meta_title VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN IF NOT EXISTS meta_description TEXT NOT NULL DEFAULT '';

ALTER TABLE tags ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE tags ADD COLUMN IF NOT EXISTS meta_title VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE tags ADD COLUMN IF NOT EXISTS meta_description TEXT NOT NULL DEFAULT '';

ALTER TABLE media ADD COLUMN IF NOT EXISTS title VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE media ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE media ADD COLUMN IF NOT EXISTS caption TEXT NOT NULL DEFAULT '';
ALTER TABLE media ADD COLUMN IF NOT EXISTS width INTEGER;
ALTER TABLE media ADD COLUMN IF NOT EXISTS height INTEGER;


-- Phase 2 SEO, Growth & Engagement Extensions
ALTER TABLE posts ADD COLUMN IF NOT EXISTS schema_type VARCHAR(40) NOT NULL DEFAULT 'BlogPosting';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS custom_schema_json TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS comments_enabled BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS redirects (
  id SERIAL PRIMARY KEY,
  old_path VARCHAR(500) UNIQUE NOT NULL,
  new_path VARCHAR(500) NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 301,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  hits INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS not_found_logs (
  id SERIAL PRIMARY KEY,
  path VARCHAR(500) UNIQUE NOT NULL,
  referrer TEXT NOT NULL DEFAULT '',
  hits INTEGER NOT NULL DEFAULT 1,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS post_revisions (
  id SERIAL PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author_name VARCHAR(120) NOT NULL DEFAULT 'Admin',
  title VARCHAR(255) NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_post_revisions_post_created ON post_revisions(post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS newsletter_campaigns (
  id SERIAL PRIMARY KEY,
  subject VARCHAR(255) NOT NULL,
  template_name VARCHAR(80) NOT NULL DEFAULT 'announcement',
  content_html TEXT NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'draft',
  recipient_count INTEGER NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS analytics_events (
  id SERIAL PRIMARY KEY,
  path VARCHAR(500) NOT NULL,
  post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  category_slug VARCHAR(120) NOT NULL DEFAULT '',
  referrer TEXT NOT NULL DEFAULT '',
  device_type VARCHAR(24) NOT NULL DEFAULT 'desktop',
  session_id VARCHAR(80) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_analytics_events_created ON analytics_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_events_path ON analytics_events(path);


-- Code Manager Module Tables (idempotent)
CREATE TABLE IF NOT EXISTS code_snippets (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  code_type VARCHAR(16) NOT NULL CHECK (code_type IN ('html', 'css', 'js')),
  code_content TEXT NOT NULL DEFAULT '',
  placement VARCHAR(32) NOT NULL DEFAULT 'head' CHECK (placement IN ('head', 'body_start', 'body_end')),
  target_scope VARCHAR(32) NOT NULL DEFAULT 'public_only' CHECK (target_scope IN ('entire_site', 'public_only', 'selected_pages')),
  target_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  loading_strategy VARCHAR(16) NOT NULL DEFAULT 'defer' CHECK (loading_strategy IN ('normal', 'async', 'defer')),
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'disabled')),
  validation_status VARCHAR(20) NOT NULL DEFAULT 'valid' CHECK (validation_status IN ('valid', 'warning', 'error')),
  validation_messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_code_snippets_status_placement ON code_snippets(status, placement);
CREATE INDEX IF NOT EXISTS idx_code_snippets_updated ON code_snippets(updated_at DESC);

CREATE TABLE IF NOT EXISTS code_snippet_revisions (
  id SERIAL PRIMARY KEY,
  snippet_id INTEGER NOT NULL REFERENCES code_snippets(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  code_content TEXT NOT NULL,
  configuration_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  change_type VARCHAR(32) NOT NULL DEFAULT 'edited',
  changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  changed_by_name VARCHAR(120) NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_code_snippet_revisions_snippet ON code_snippet_revisions(snippet_id, version DESC);

CREATE TABLE IF NOT EXISTS code_integrations (
  id SERIAL PRIMARY KEY,
  provider VARCHAR(64) UNIQUE NOT NULL,
  display_name VARCHAR(160) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  configuration JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  verification_status VARCHAR(32) NOT NULL DEFAULT 'not_configured',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO code_integrations (provider, display_name, description, configuration, enabled, verification_status)
VALUES
  ('google_analytics', 'Google Analytics (GA4)', 'Track website traffic and engagement with a GA4 Measurement ID (G-XXXXXXXXXX).', '{"measurementId":"","loadingStrategy":"async","targetScope":"public_only","targetRules":{}}'::jsonb, FALSE, 'not_configured'),
  ('google_tag_manager', 'Google Tag Manager', 'Deploy managed tags and analytics containers (GTM-XXXXXXX) across head and body_start.', '{"containerId":"","placement":"head","targetScope":"public_only","targetRules":{}}'::jsonb, FALSE, 'not_configured'),
  ('meta_pixel', 'Meta Pixel', 'Measure conversions and audiences with Facebook/Meta Pixel ID.', '{"pixelId":"","targetScope":"public_only","targetRules":{}}'::jsonb, FALSE, 'not_configured'),
  ('google_search_console', 'Google Search Console', 'Verify site ownership via meta tag verification token or follow DNS/HTML instructions.', '{"verificationMethod":"meta_tag","verificationToken":"","dnsTxtHint":""}'::jsonb, FALSE, 'not_configured'),
  ('chat_widget', 'Chat Widget', 'Embed live support chat scripts (e.g. Tawk.to, Crisp, Intercom) in body_end.', '{"providerName":"","widgetCode":"","placement":"body_end","targetScope":"public_only","targetRules":{}}'::jsonb, FALSE, 'not_configured'),
  ('custom', 'Custom Integration', 'Configure custom third-party scripts or verification tags through shared settings.', '{"providerName":"","customCode":"","placement":"head","codeType":"html","targetScope":"public_only","targetRules":{}}'::jsonb, FALSE, 'not_configured')
ON CONFLICT (provider) DO NOTHING;

INSERT INTO settings (key, value, is_encrypted)
VALUES (
  'code_manager_settings',
  '{
    "enabled": true,
    "defaultStatus": "draft",
    "defaultScope": "public_only",
    "maxSnippetSize": 100000,
    "allowedCodeTypes": ["html", "css", "js"],
    "revisionRetention": 25,
    "defaultJsStrategy": "defer",
    "autoInvalidateCache": true,
    "duplicateIntegrationCheck": true,
    "loadingDiagnostics": true,
    "permissions": {
      "admin": { "view": true, "create": true, "edit": true, "toggle": true, "delete": true, "integrations": true, "restore": true, "settings": true },
      "editor": { "view": true, "create": true, "edit": true, "toggle": false, "delete": false, "integrations": false, "restore": false, "settings": false },
      "author": { "view": false, "create": false, "edit": false, "toggle": false, "delete": false, "integrations": false, "restore": false, "settings": false },
      "contributor": { "view": false, "create": false, "edit": false, "toggle": false, "delete": false, "integrations": false, "restore": false, "settings": false },
      "subscriber": { "view": false, "create": false, "edit": false, "toggle": false, "delete": false, "integrations": false, "restore": false, "settings": false }
    }
  }'::jsonb,
  FALSE
)
ON CONFLICT (key) DO NOTHING;
