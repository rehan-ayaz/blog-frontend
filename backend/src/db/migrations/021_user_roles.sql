UPDATE users SET role = 'admin', updated_at = NOW() WHERE role = 'super_admin';

ALTER TABLE users ADD CONSTRAINT users_supported_role
  CHECK (role IN ('admin', 'editor', 'author', 'contributor', 'subscriber'));

UPDATE settings
SET value = value #- '{permissions,super_admin}', updated_at = NOW()
WHERE key = 'code_manager_settings'
  AND jsonb_typeof(value->'permissions') = 'object'
  AND (value->'permissions') ? 'super_admin';
