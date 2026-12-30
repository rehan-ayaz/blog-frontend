-- Keep page revision history separate from post revisions.
CREATE TABLE IF NOT EXISTS page_revisions (
  id SERIAL PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author_name VARCHAR(120) NOT NULL DEFAULT 'Admin',
  title VARCHAR(255) NOT NULL,
  content_html TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_page_revisions_page_id ON page_revisions(page_id, id DESC);
