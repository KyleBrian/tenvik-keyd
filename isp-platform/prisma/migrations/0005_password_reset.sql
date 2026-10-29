-- ---------------------------------------------------------------------------
-- Password reset tokens.
--
-- Tenant-scoped, like everything else that belongs to an operator: the reset
-- flow looks the staff user up by email WITHIN a tenant, because an email
-- address is unique per operator and not globally.
--
-- Only the SHA-256 of the token is stored. The raw token exists in the
-- emailed link and nowhere else.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  staff_user_id uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash    text NOT NULL,
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  requested_ip  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_tenant_idx ON password_reset_tokens (tenant_id);
CREATE INDEX IF NOT EXISTS password_reset_tokens_expires_idx ON password_reset_tokens (expires_at);

DO $$
DECLARE
  t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    EXECUTE 'ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY';

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'password_reset_tokens'
        AND policyname = 'tenant_isolation'
    ) THEN
      EXECUTE
        'CREATE POLICY tenant_isolation ON password_reset_tokens
         USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
         WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)';
    END IF;

    GRANT SELECT, INSERT, UPDATE, DELETE ON password_reset_tokens TO app_user;
  ELSE
    RAISE NOTICE 'role app_user does not exist; skipping grants on password_reset_tokens';
  END IF;
END $$;
