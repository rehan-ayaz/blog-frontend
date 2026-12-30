-- Validate only the Article Reader record in the existing settings table.
ALTER TABLE settings ADD CONSTRAINT settings_article_reader_valid CHECK (
  key <> 'article_reader' OR (
    NOT is_encrypted
    AND jsonb_typeof(value) = 'object'
    AND value ?& ARRAY['enabled', 'position', 'speed', 'voice', 'showSpeed', 'showVoice', 'stopOnArticleChange']
    AND value - ARRAY['enabled', 'position', 'speed', 'voice', 'showSpeed', 'showVoice', 'stopOnArticleChange'] = '{}'::jsonb
    AND jsonb_typeof(value->'enabled') = 'boolean'
    AND value->'position' IN ('"below_title"'::jsonb, '"before_content"'::jsonb, '"after_introduction"'::jsonb)
    AND value->'speed' IN ('0.75'::jsonb, '1'::jsonb, '1.25'::jsonb, '1.5'::jsonb, '2'::jsonb)
    AND value->'voice' IN ('"system"'::jsonb, '"article_language"'::jsonb)
    AND jsonb_typeof(value->'showSpeed') = 'boolean'
    AND jsonb_typeof(value->'showVoice') = 'boolean'
    AND jsonb_typeof(value->'stopOnArticleChange') = 'boolean'
  )
);
