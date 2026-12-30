-- Retire unused Instagram integration, preserving manually selected images, profile and other footer fields.
DELETE FROM public.settings WHERE key='footer_instagram_connection';
DROP TABLE IF EXISTS public.instagram_oauth_attempt;
WITH adapted AS (
  SELECT key, CASE
    WHEN jsonb_typeof(value->'instagram_items')='array' THEN jsonb_set(
      value - 'instagram_count' - 'instagram_post_links', '{instagram_items}',
      COALESCE((SELECT jsonb_agg(item ORDER BY ord) FROM jsonb_array_elements(value->'instagram_items') WITH ORDINALITY AS items(item, ord)
        WHERE COALESCE(item->>'imageUrl','') !~ '^/images/insta/insta-[1-6]\.jpg$'), '[]'::jsonb))
    ELSE value - 'instagram_count' - 'instagram_post_links'
  END AS clean
  FROM public.settings WHERE key='footer_config' AND jsonb_typeof(value)='object'
)
UPDATE public.settings s SET value=adapted.clean, updated_at=clock_timestamp()
FROM adapted WHERE s.key=adapted.key AND s.value IS DISTINCT FROM adapted.clean;
