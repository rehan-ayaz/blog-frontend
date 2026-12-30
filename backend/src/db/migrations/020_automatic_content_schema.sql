-- Make new posts inherit the global default without altering existing saved choices.
ALTER TABLE posts ALTER COLUMN schema_type SET DEFAULT 'Automatic';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS schema_type VARCHAR(40) NOT NULL DEFAULT 'Automatic';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS custom_schema_json TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN IF NOT EXISTS faqs JSONB NOT NULL DEFAULT '[]'::jsonb;
