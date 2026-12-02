-- 0040: separate platform audit access and minimise retained identity data.
--
-- Null-tenant events are platform-level records. They are NOT visible to a
-- tenant session. A platform administrator must be present in the explicit
-- database allow-list and enter through withPlatformAdmin().

CREATE TABLE IF NOT EXISTS platform_admins (
  identity_id uuid PRIMARY KEY REFERENCES identities(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_admins FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_admins_read_self ON platform_admins;
CREATE POLICY platform_admins_read_self ON platform_admins
  FOR SELECT TO app_user
  USING (identity_id = nullif(current_setting('app.identity_id', true), '')::uuid);
GRANT SELECT ON platform_admins TO app_user;

-- Historical account deletion events previously copied the deleted email
-- into audit_logs.actor_email and login_attempts.email. Use the old audit
-- value to identify and anonymise those sign-in rows before removing the
-- persistent actor-email column entirely.
ALTER TABLE audit_logs NO FORCE ROW LEVEL SECURITY;
ALTER TABLE login_attempts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'audit_logs'
               AND column_name = 'actor_email') THEN
    UPDATE login_attempts
       SET email = NULL
     WHERE lower(email) IN (
       SELECT DISTINCT lower(actor_email)
         FROM audit_logs
        WHERE action = 'account.deleted' AND actor_email IS NOT NULL
     );

    UPDATE invitations
       SET email = 'deleted-account@invalid.invalid',
           status = CASE WHEN status = 'pending' THEN 'revoked' ELSE status END
     WHERE lower(email) IN (
       SELECT DISTINCT lower(actor_email)
         FROM audit_logs
        WHERE action = 'account.deleted' AND actor_email IS NOT NULL
     );

    UPDATE audit_logs
       SET actor_identity_id = NULL,
           actor_staff_id = NULL,
           ip = NULL,
           user_agent = NULL,
           request_id = NULL
     WHERE lower(actor_email) IN (
       SELECT DISTINCT lower(actor_email)
         FROM audit_logs
        WHERE action = 'account.deleted' AND actor_email IS NOT NULL
     );

    UPDATE audit_logs
       SET entity_id = NULL,
           before = CASE WHEN jsonb_typeof(before) = 'object'
                         THEN before - 'email' - 'actorEmail' - 'fullName' - 'phone'
                         ELSE before END,
           after = CASE WHEN jsonb_typeof(after) = 'object'
                        THEN after - 'email' - 'actorEmail' - 'fullName' - 'phone'
                        ELSE after END
     WHERE action = 'account.deleted';

    UPDATE audit_logs
       SET before = CASE WHEN jsonb_typeof(before) = 'object'
                         THEN before - 'email' - 'actorEmail'
                         ELSE before END,
           after = CASE WHEN jsonb_typeof(after) = 'object'
                        THEN after - 'email' - 'actorEmail'
                        ELSE after END
     WHERE action IN ('account.email_changed', 'invitation.created');
  END IF;
END $$;

ALTER TABLE audit_logs DROP COLUMN IF EXISTS actor_email;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE login_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;

-- Tenant sessions see only their own rows. Null-tenant records are
-- accessible only through a verified platform-admin context. The
-- subquery checks both context values against the allow-list; setting a
-- GUC alone is not sufficient.
DROP POLICY IF EXISTS audit_logs_tenant_isolation ON audit_logs;
CREATE POLICY audit_logs_tenant_isolation ON audit_logs
  FOR SELECT TO app_user
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR (
      tenant_id IS NULL
      AND EXISTS (
        SELECT 1 FROM platform_admins pa
         WHERE pa.identity_id = nullif(current_setting('app.platform_admin_id', true), '')::uuid
           AND pa.identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
      )
    )
  );

DROP POLICY IF EXISTS audit_logs_tenant_insert ON audit_logs;
CREATE POLICY audit_logs_tenant_insert ON audit_logs
  FOR INSERT TO app_user
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR (
      tenant_id IS NULL
      AND actor_identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
    )
  );

-- An identity may anonymise invitations addressed to its own email when
-- deleting its account. The new email must be a non-routable tombstone.
DROP POLICY IF EXISTS invitations_anonymise_self ON invitations;
CREATE POLICY invitations_anonymise_self ON invitations
  FOR UPDATE TO app_user
  USING (
    email = (
      SELECT i.email FROM identities i
       WHERE i.id = nullif(current_setting('app.identity_id', true), '')::uuid
    )
  )
  WITH CHECK (email = 'deleted-account@invalid.invalid');

-- Sign-in telemetry follows the same read boundary. A person may also
-- anonymise their own historic login attempts during account deletion.
DROP POLICY IF EXISTS login_attempts_tenant_isolation ON login_attempts;
DROP POLICY IF EXISTS login_attempts_tenant_insert ON login_attempts;
DROP POLICY IF EXISTS login_attempts_read ON login_attempts;
DROP POLICY IF EXISTS login_attempts_update ON login_attempts;
DROP POLICY IF EXISTS login_attempts_delete ON login_attempts;
DROP POLICY IF EXISTS login_attempts_insert ON login_attempts;
CREATE POLICY login_attempts_insert ON login_attempts
  FOR INSERT TO app_user WITH CHECK (true);

CREATE POLICY login_attempts_read ON login_attempts
  FOR SELECT TO app_user
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    OR (
      tenant_id IS NULL
      AND EXISTS (
        SELECT 1 FROM platform_admins pa
         WHERE pa.identity_id = nullif(current_setting('app.platform_admin_id', true), '')::uuid
           AND pa.identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
      )
    )
  );

DROP POLICY IF EXISTS login_attempts_anonymise_self ON login_attempts;
CREATE POLICY login_attempts_anonymise_self ON login_attempts
  FOR UPDATE TO app_user
  USING (
    email IS NOT NULL
    AND email = (
      SELECT i.email FROM identities i
       WHERE i.id = nullif(current_setting('app.identity_id', true), '')::uuid
    )
  )
  WITH CHECK (email IS NULL);

-- Authentication telemetry is useful for incident response, but it is not
-- a permanent customer record. Keep 90 days, then allow only expired rows
-- to be removed. The scheduled worker runs this bounded cleanup every five minutes.
DROP POLICY IF EXISTS login_attempts_expired_delete ON login_attempts;
CREATE POLICY login_attempts_expired_delete ON login_attempts
  FOR DELETE TO app_user
  USING (created_at < now() - interval '90 days');
CREATE INDEX IF NOT EXISTS login_attempts_created_at_idx
  ON login_attempts (created_at);

-- Platform admins are provisioned by a database owner, never by a tenant
-- API. See docs/security/platform-admin-bootstrap.md.
