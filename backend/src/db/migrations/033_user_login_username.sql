ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(64);
ALTER TABLE users ADD CONSTRAINT users_username_normalized_check
  CHECK (username IS NULL OR username ~ '^[a-z0-9][a-z0-9._-]{2,63}$');
CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users(username) WHERE username IS NOT NULL;