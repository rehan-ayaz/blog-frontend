-- Replace only the original fabricated starter copy; preserve all customized settings.
UPDATE public.settings
SET value = jsonb_set(value, '{newsletter_headline}', to_jsonb('Subscribe to our newsletter!'::text)),
    updated_at = clock_timestamp()
WHERE key = 'site_contact' AND NOT is_encrypted
  AND value->>'newsletter_headline' = 'Join 70,000 subscribers!';

-- An unchanged starter override should inherit the shared editable headline.
UPDATE public.settings
SET value = jsonb_set(value, '{sidebar,newsletter,headline}', 'null'::jsonb),
    updated_at = clock_timestamp()
WHERE key = 'homepage' AND NOT is_encrypted
  AND value#>>'{sidebar,newsletter,headline}' = 'Join 70,000 subscribers!';
