-- Additive security activity metadata. Existing audit events remain intact.
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS security_context JSONB NOT NULL DEFAULT '{}'::jsonb;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='audit_logs'::regclass AND conname='audit_security_context_is_object') THEN
    ALTER TABLE audit_logs ADD CONSTRAINT audit_security_context_is_object CHECK (jsonb_typeof(security_context)='object' AND octet_length(security_context::text) <= 8192);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created_at ON audit_logs(action, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_known_device ON audit_logs(user_id, (security_context->>'deviceId'), created_at DESC)
  WHERE action IN ('auth.login','auth.register') AND security_context ? 'deviceId';
