-- AI Support data is isolated from existing CMS settings and content.
CREATE TABLE IF NOT EXISTS ai_support_settings (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_provider_credentials (
  provider TEXT PRIMARY KEY CHECK (provider IN ('openai','gemini','grok')),
  encrypted_key TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  models JSONB NOT NULL DEFAULT '[]'::jsonb,
  tested_at TIMESTAMPTZ,
  test_status TEXT CHECK (test_status IN ('connected','failed')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_conversations (
  id BIGSERIAL PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_owner_date ON ai_conversations(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_retention ON ai_conversations(updated_at);
CREATE TABLE IF NOT EXISTS ai_messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content TEXT NOT NULL CHECK(length(content) <= 24000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation ON ai_messages(conversation_id,id DESC);
CREATE TABLE IF NOT EXISTS ai_memories (
  id BIGSERIAL PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  normalized_hash TEXT NOT NULL,
  content TEXT NOT NULL CHECK(length(content) <= 1000),
  kind TEXT NOT NULL CHECK(kind IN ('preference','context','correction')),
  approved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  UNIQUE(owner_id,normalized_hash)
);
CREATE INDEX IF NOT EXISTS idx_ai_memories_owner ON ai_memories(owner_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS ai_knowledge (
  id BIGSERIAL PRIMARY KEY,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title VARCHAR(120) NOT NULL,
  content TEXT NOT NULL CHECK(length(content) <= 4000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_status ON ai_knowledge(status,updated_at DESC);
CREATE TABLE IF NOT EXISTS ai_feedback (
  id BIGSERIAL PRIMARY KEY,
  message_id BIGINT NOT NULL REFERENCES ai_messages(id) ON DELETE CASCADE,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  helpful BOOLEAN NOT NULL,
  correction TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(message_id,owner_id)
);
CREATE TABLE IF NOT EXISTS ai_usage (
  id BIGSERIAL PRIMARY KEY,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','success','failed','rate_limited')),
  provider_tokens INTEGER CHECK(provider_tokens >= 0),
  reserved_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER,
  error_code VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_date ON ai_usage(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_owner_date ON ai_usage(owner_id,created_at DESC);
