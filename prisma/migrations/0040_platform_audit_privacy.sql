-- 0040: separate platform audit access and minimise retained identity data.
--
-- Null-tenant events are platform-level records. They are NOT visible to a
-- tenant session. A platform administrator must be present in the explicit
-- database allow-list and enter through withPlatformAdmin().

CREATE TABLE IF NOT EXISTS platform_admins (
  identity_id uuid PRIMARY KEY REFERENCES identities(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The application connection must be able to enter this role after checking
-- the authenticated identity against the allow-list. app_user is deliberately
-- NOT a member, so a tenant transaction cannot promote itself.
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'platform_audit_reader') THEN
    EXECUTE 'CREATE ROLE platform_audit_reader NOLOGIN';
  END IF;
END
$role$;
ALTER ROLE platform_audit_reader NOLOGIN NOCREATEDB NOCREATEROLE NOINHERIT;
DO $privileged_roles$
BEGIN
  IF current_user = 'app_user' THEN
    RAISE EXCEPTION 'Migrations must run as a trusted database owner, not app_user';
  END IF;
  EXECUTE format('GRANT platform_audit_reader TO %I', current_user);
  EXECUTE format('GRANT app_user TO %I', current_user);
END
$privileged_roles$;
REVOKE platform_audit_reader FROM app_user;

-- The trusted database connection checks the allow-list before switching
-- roles. app_user has no direct access to the allow-list.
ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_admins NO FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_admins_read_self ON platform_admins;
REVOKE ALL ON platform_admins FROM app_user;

-- Historical account deletion events previously copied the deleted email
-- into audit_logs.actor_email and login_attempts.email. Use the old audit
-- value to identify and anonymise those sign-in rows before removing the
-- persistent actor-email column entirely.
ALTER TABLE audit_logs NO FORCE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS audit_log_anonymisation_only ON audit_logs;
ALTER TABLE login_attempts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE staff_users NO FORCE ROW LEVEL SECURITY;

DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'audit_logs'
               AND column_name = 'actor_email') THEN
    UPDATE login_attempts l
       SET email = NULL
     WHERE l.email IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM audit_logs d
          WHERE d.action = 'account.deleted'
            AND d.actor_email IS NOT NULL
            AND lower(d.actor_email) = lower(l.email)
            AND l.created_at <= d.created_at
       );

    -- Only remove staff rows that predate the matching deletion. An email
    -- may later be reused by a new identity; its newer records must survive.
    DELETE FROM staff_users s
     WHERE s.identity_id IS NULL
       AND EXISTS (
         SELECT 1 FROM audit_logs d
          WHERE d.action = 'account.deleted'
            AND d.actor_email IS NOT NULL
            AND lower(d.actor_email) = lower(s.email)
            AND s.created_at <= d.created_at
       );

    UPDATE invitations i
       SET email = 'deleted-account@invalid.invalid',
           status = CASE WHEN i.status = 'pending' THEN 'revoked' ELSE i.status END
     WHERE EXISTS (
       SELECT 1 FROM audit_logs d
        WHERE d.action = 'account.deleted'
          AND d.actor_email IS NOT NULL
          AND lower(d.actor_email) = lower(i.email)
          AND i.created_at <= d.created_at
     );

    UPDATE audit_logs a
       SET actor_identity_id = NULL,
           actor_staff_id = NULL,
           ip = NULL,
           user_agent = NULL,
           request_id = NULL
     WHERE EXISTS (
       SELECT 1 FROM audit_logs d
        WHERE d.action = 'account.deleted'
          AND d.actor_email IS NOT NULL
          AND lower(d.actor_email) = lower(a.actor_email)
          AND a.created_at <= d.created_at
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
END $migration$;

-- Apply the retention boundary to the existing dataset as well as future rows.
DELETE FROM login_attempts WHERE created_at < now() - interval '90 days';

-- A deleted site has no live row to justify retaining its identifying
-- snapshot. Keep the fact that an event occurred, but remove the orphaned
-- site identifier and before/after payload from the audit trail.
ALTER TABLE sites NO FORCE ROW LEVEL SECURITY;
UPDATE audit_logs a
   SET entity_id = NULL,
       before = NULL,
       after = NULL
 WHERE a.entity = 'site'
   AND a.tenant_id IS NOT NULL
   AND a.entity_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM sites s
      WHERE s.id::text = a.entity_id
        AND s.tenant_id = a.tenant_id
   );

ALTER TABLE sites FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS actor_email;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE login_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE staff_users FORCE ROW LEVEL SECURITY;

-- During account deletion, an identity may remove only its own staff rows
-- across organisations, including legacy orphan rows with the same email.
DROP POLICY IF EXISTS staff_users_delete_identity ON staff_users;
CREATE POLICY staff_users_delete_identity ON staff_users
  FOR DELETE TO app_user
  USING (
    identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
    OR (
      identity_id IS NULL
      AND lower(email) = (
        SELECT lower(i.email) FROM identities i
         WHERE i.id = nullif(current_setting('app.identity_id', true), '')::uuid
      )
    )
  );

-- Identity deletion must remove its staff authorisation rows, not leave
-- orphaned email/name/phone records with identity_id set to NULL.
DO $fk$
DECLARE
  constraint_row record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.staff_users'::regclass
       AND contype = 'f'
       AND pg_get_constraintdef(oid) ILIKE '%FOREIGN KEY (identity_id)%ON DELETE CASCADE%'
  ) THEN
    FOR constraint_row IN
      SELECT conname FROM pg_constraint
       WHERE conrelid = 'public.staff_users'::regclass
         AND contype = 'f'
         AND pg_get_constraintdef(oid) ILIKE '%FOREIGN KEY (identity_id)%'
    LOOP
      EXECUTE format('ALTER TABLE public.staff_users DROP CONSTRAINT %I', constraint_row.conname);
    END LOOP;
    ALTER TABLE staff_users
      ADD CONSTRAINT staff_users_identity_id_fkey
      FOREIGN KEY (identity_id) REFERENCES identities(id) ON DELETE CASCADE;
  END IF;
END
$fk$;

-- Remove the former identity-GUC self-read policies on upgrades as well.
-- They were intentionally replaced with update-only anonymisation policies;
-- ordinary app_user sessions must never read global null-tenant audit/attempts.
DROP POLICY IF EXISTS audit_logs_read_self ON audit_logs;
DROP POLICY IF EXISTS login_attempts_read_self ON login_attempts;
DROP POLICY IF EXISTS invitations_read_self ON invitations;

-- Tenant sessions see only their own rows. Platform-level rows require a
-- separate database role; custom GUCs are not an authorisation boundary.
DROP POLICY IF EXISTS audit_logs_tenant_isolation ON audit_logs;
CREATE POLICY audit_logs_tenant_isolation ON audit_logs
  FOR SELECT TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS audit_logs_platform_reader ON audit_logs;
CREATE POLICY audit_logs_platform_reader ON audit_logs
  FOR SELECT TO platform_audit_reader
  USING (tenant_id IS NULL);
REVOKE ALL ON audit_logs FROM platform_audit_reader;
GRANT SELECT (id, tenant_id, action, entity, actor_role, created_at)
  ON audit_logs TO platform_audit_reader;

DROP POLICY IF EXISTS audit_logs_anonymise_self ON audit_logs;
CREATE POLICY audit_logs_anonymise_self ON audit_logs
  FOR UPDATE TO app_user
  USING (
    actor_identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  )
  WITH CHECK (
    (
      actor_identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
      OR actor_identity_id IS NULL
    )
    AND actor_staff_id IS NULL
    AND ip IS NULL
    AND user_agent IS NULL
    AND request_id IS NULL
  );

-- The only permitted audit-log update is anonymising the actor metadata of
-- the identity performing account deletion. This trigger keeps the event,
-- target, role, timestamps and before/after evidence immutable.
CREATE OR REPLACE FUNCTION prevent_audit_log_rewrite()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $audit$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.actor_role IS DISTINCT FROM OLD.actor_role
     OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.entity IS DISTINCT FROM OLD.entity
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
     OR NEW.before IS DISTINCT FROM OLD.before
     OR NEW.after IS DISTINCT FROM OLD.after
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'audit log evidence is immutable';
  END IF;
  IF NEW.actor_identity_id IS DISTINCT FROM OLD.actor_identity_id
     AND NEW.actor_identity_id IS NOT NULL THEN
    RAISE EXCEPTION 'audit actor identity may only be retained or cleared';
  END IF;
  IF NEW.actor_staff_id IS NOT NULL
     OR NEW.ip IS NOT NULL
     OR NEW.user_agent IS NOT NULL
     OR NEW.request_id IS NOT NULL THEN
    RAISE EXCEPTION 'audit actor metadata may only be cleared';
  END IF;
  RETURN NEW;
END;
$audit$;

DROP TRIGGER IF EXISTS audit_log_anonymisation_only ON audit_logs;
CREATE TRIGGER audit_log_anonymisation_only
  BEFORE UPDATE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_rewrite();


-- A dedicated NOLOGIN role owns the narrow retention function. Granting
-- BYPASSRLS requires a superuser, so the migration cannot set it when run by
-- the database owner. It must be granted out-of-band by a superuser before
-- identity deletion cleanup can bypass RLS.
DO $retention_owner$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'identity_retention') THEN
    EXECUTE 'CREATE ROLE identity_retention NOLOGIN';
  END IF;
  EXECUTE 'ALTER ROLE identity_retention NOLOGIN NOCREATEDB NOCREATEROLE INHERIT';
  EXECUTE format('GRANT identity_retention TO %I', current_user);
END
$retention_owner$;

GRANT SELECT ON public.identities TO identity_retention;
GRANT SELECT, UPDATE ON public.audit_logs TO identity_retention;
GRANT SELECT, DELETE ON public.staff_users TO identity_retention;
GRANT SELECT, UPDATE ON public.login_attempts TO identity_retention;
GRANT SELECT, UPDATE ON public.invitations TO identity_retention;

-- prepare_identity_deletion runs with row_security = off. A table with RLS on
-- and no policy for the executing role raises 42501 instead of filtering, so
-- the retention role needs explicit policies. It is NOLOGIN and reachable only
-- through the scope-checked SECURITY DEFINER function.
DROP POLICY IF EXISTS identity_retention_identities_read ON public.identities;
CREATE POLICY identity_retention_identities_read ON public.identities
  FOR SELECT TO identity_retention USING (true);

DROP POLICY IF EXISTS identity_retention_audit_logs_read ON public.audit_logs;
CREATE POLICY identity_retention_audit_logs_read ON public.audit_logs
  FOR SELECT TO identity_retention USING (true);
DROP POLICY IF EXISTS identity_retention_audit_logs_update ON public.audit_logs;
CREATE POLICY identity_retention_audit_logs_update ON public.audit_logs
  FOR UPDATE TO identity_retention USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS identity_retention_staff_users_read ON public.staff_users;
CREATE POLICY identity_retention_staff_users_read ON public.staff_users
  FOR SELECT TO identity_retention USING (true);
DROP POLICY IF EXISTS identity_retention_staff_users_delete ON public.staff_users;
CREATE POLICY identity_retention_staff_users_delete ON public.staff_users
  FOR DELETE TO identity_retention USING (true);

DROP POLICY IF EXISTS identity_retention_login_attempts_read ON public.login_attempts;
CREATE POLICY identity_retention_login_attempts_read ON public.login_attempts
  FOR SELECT TO identity_retention USING (true);
DROP POLICY IF EXISTS identity_retention_login_attempts_update ON public.login_attempts;
CREATE POLICY identity_retention_login_attempts_update ON public.login_attempts
  FOR UPDATE TO identity_retention USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS identity_retention_invitations_read ON public.invitations;
CREATE POLICY identity_retention_invitations_read ON public.invitations
  FOR SELECT TO identity_retention USING (true);
DROP POLICY IF EXISTS identity_retention_invitations_update ON public.invitations;
CREATE POLICY identity_retention_invitations_update ON public.invitations
  FOR UPDATE TO identity_retention USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION prepare_identity_deletion(p_identity_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $retention$
DECLARE
  v_email text;
BEGIN
  IF p_identity_id IS NULL
     OR p_identity_id IS DISTINCT FROM nullif(current_setting('app.identity_id', true), '')::uuid THEN
    RAISE EXCEPTION 'identity deletion scope mismatch';
  END IF;

  SELECT i.email INTO v_email
    FROM public.identities i
   WHERE i.id = p_identity_id;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'identity not found for deletion';
  END IF;

  UPDATE public.audit_logs a
     SET actor_identity_id = NULL,
         actor_staff_id = NULL,
         ip = NULL,
         user_agent = NULL,
         request_id = NULL
   WHERE a.actor_identity_id = p_identity_id
      OR a.actor_staff_id IN (
        SELECT s.id FROM public.staff_users s
         WHERE s.identity_id = p_identity_id
            OR (s.identity_id IS NULL AND lower(s.email) = lower(v_email))
      );

  DELETE FROM public.staff_users s
   WHERE s.identity_id = p_identity_id
      OR (s.identity_id IS NULL AND lower(s.email) = lower(v_email));

  UPDATE public.login_attempts
     SET email = NULL
   WHERE lower(email) = lower(v_email);

  UPDATE public.invitations
     SET email = 'deleted-account@invalid.invalid',
         status = CASE WHEN status = 'pending' THEN 'revoked' ELSE status END
   WHERE lower(email) = lower(v_email);

  RETURN true;
END;
$retention$;

-- OWNER TO requires the new owner to hold CREATE on the function's schema.
-- public no longer grants CREATE to PUBLIC, so grant it only for the transfer.
GRANT CREATE ON SCHEMA public TO identity_retention;
ALTER FUNCTION prepare_identity_deletion(uuid) OWNER TO identity_retention;
REVOKE CREATE ON SCHEMA public FROM identity_retention;
REVOKE ALL ON FUNCTION prepare_identity_deletion(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prepare_identity_deletion(uuid) TO app_user;
DO $retention_owner_cleanup$
BEGIN
  EXECUTE format('REVOKE identity_retention FROM %I', current_user);
  EXECUTE 'REVOKE identity_retention FROM app_user';
END
$retention_owner_cleanup$;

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

-- Account cleanup uses UPDATE policies only; it does not grant a SELECT
-- path to other tenants' invitation rows or global login telemetry.
DROP POLICY IF EXISTS invitations_read ON invitations;
CREATE POLICY invitations_read ON invitations
  FOR SELECT TO app_user
  USING (
    token_hash = nullif(current_setting('app.invite_token', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS invitations_anonymise_self ON invitations;
CREATE POLICY invitations_anonymise_self ON invitations
  FOR UPDATE TO app_user
  USING (
    lower(email) = lower((
      SELECT i.email FROM identities i
       WHERE i.id = nullif(current_setting('app.identity_id', true), '')::uuid
    ))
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
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS login_attempts_platform_reader ON login_attempts;
CREATE POLICY login_attempts_platform_reader ON login_attempts
  FOR SELECT TO platform_audit_reader
  USING (tenant_id IS NULL);
REVOKE ALL ON login_attempts FROM platform_audit_reader;
GRANT SELECT (id, tenant_id, ok, reason, created_at)
  ON login_attempts TO platform_audit_reader;

DROP POLICY IF EXISTS login_attempts_anonymise_self ON login_attempts;
CREATE POLICY login_attempts_anonymise_self ON login_attempts
  FOR UPDATE TO app_user
  USING (
    email IS NOT NULL
    AND lower(email) = lower((
      SELECT i.email FROM identities i
       WHERE i.id = nullif(current_setting('app.identity_id', true), '')::uuid
    ))
  )
  WITH CHECK (email IS NULL);

-- Authentication telemetry is useful for incident response, but it is not
-- a permanent customer record. Keep 90 days, then allow only the dedicated
-- retention role to see the expiry timestamp and delete expired rows.
DO $retention_role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'login_attempt_retention') THEN
    EXECUTE 'CREATE ROLE login_attempt_retention NOLOGIN';
  END IF;
END
$retention_role$;
ALTER ROLE login_attempt_retention NOLOGIN NOCREATEDB NOCREATEROLE NOINHERIT;
-- Remove any historical membership from the connection principal. The
-- cleanup function below is the only supported entry point.
DO $retention_revoke$
BEGIN
  EXECUTE format('REVOKE login_attempt_retention FROM %I', current_user);
END
$retention_revoke$;
REVOKE login_attempt_retention FROM app_user;

DROP POLICY IF EXISTS login_attempts_expired_delete ON login_attempts;
DROP POLICY IF EXISTS login_attempts_retention_read ON login_attempts;
CREATE POLICY login_attempts_retention_read ON login_attempts
  FOR SELECT TO login_attempt_retention
  USING (created_at < now() - interval '90 days');
CREATE POLICY login_attempts_expired_delete ON login_attempts
  FOR DELETE TO login_attempt_retention
  USING (created_at < now() - interval '90 days');
REVOKE ALL ON login_attempts FROM login_attempt_retention;
GRANT SELECT (created_at), DELETE ON login_attempts TO login_attempt_retention;
CREATE INDEX IF NOT EXISTS login_attempts_created_at_idx
  ON login_attempts (created_at);


-- Run the bounded retention operation through a narrow SECURITY DEFINER
-- entry point. The role itself is never granted to the runtime principal.
CREATE OR REPLACE FUNCTION cleanup_expired_login_attempts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $cleanup$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.login_attempts
   WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$cleanup$;

GRANT login_attempt_retention TO current_user;
GRANT CREATE ON SCHEMA public TO login_attempt_retention;
ALTER FUNCTION cleanup_expired_login_attempts() OWNER TO login_attempt_retention;
REVOKE CREATE ON SCHEMA public FROM login_attempt_retention;
REVOKE login_attempt_retention FROM current_user;
REVOKE ALL ON FUNCTION cleanup_expired_login_attempts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup_expired_login_attempts() TO app_user;

-- A tenant-less native session is still a real identity session. Permit its
-- creation and subsequent identity-scoped lookup only when the authenticated
-- identity context is present; tenant sessions continue to use the existing
-- tenant policy. A tenant-less identity cannot see another person's session.
DROP POLICY IF EXISTS sessions_read_identity ON sessions;
CREATE POLICY sessions_read_identity ON sessions
  FOR SELECT TO app_user
  USING (
    tenant_id IS NULL
    AND identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  );

DROP POLICY IF EXISTS sessions_insert_identity ON sessions;
CREATE POLICY sessions_insert_identity ON sessions
  FOR INSERT TO app_user
  WITH CHECK (
    tenant_id IS NULL
    AND staff_user_id IS NULL
    AND identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM identity_tokens handoff
       WHERE handoff.token_hash = nullif(current_setting('app.token_hash', true), '')
         AND handoff.identity_id = sessions.identity_id
         AND handoff.purpose = 'native_handoff'
         AND handoff.used_at IS NOT NULL
         AND handoff.revoked_at IS NULL
         AND handoff.expires_at > now()
    )
  );

-- An identity may revoke its own sessions across organisations. This does
-- not grant access to another identity's session or to session contents.
DROP POLICY IF EXISTS sessions_delete_identity ON sessions;
CREATE POLICY sessions_delete_identity ON sessions
  FOR DELETE TO app_user
  USING (
    identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  );

-- Platform admins are provisioned by a database owner, never by a tenant
-- API. See docs/security/platform-admin-bootstrap.md.
