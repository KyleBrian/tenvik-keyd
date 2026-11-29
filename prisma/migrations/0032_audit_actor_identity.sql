-- ---------------------------------------------------------------------------
-- 0032_audit_actor_identity.sql
--
-- The audit log learns to name the PERSON who acted, and learns to accept
-- a platform-level event.
--
-- WHY THE ACTOR NEEDS AN IDENTITY
--
-- The audit row recorded the actor's staff id and the actor's email.
--
-- The staff id is the authorisation record inside one organisation, so
-- it is exactly what a platform-level action does not have: a person
-- changing their own password, or creating an organisation, is acting
-- outside any organisation. Their email was recorded, but an email is a
-- contact field — it can change, and it is not a key.
--
-- The identity id is stable and it is the person. So it is recorded
-- alongside the staff id, and the staff id stays where it is: the
-- authorisation record at the time is worth keeping even when the
-- person has since left.
--
-- WHY A PLATFORM-LEVEL ROW NEEDS THE POLICY FIXED
--
-- The audit policies compared the tenant against the setting with
--
--     tenant_id = current_setting('app.tenant_id', true)::uuid
--
-- which ERRORS when the setting is not set: an empty string is not a
-- uuid. Every other policy in the platform writes it as
--
--     tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
--
-- and this one did not. So a platform-level audit row — a row with no
-- tenant — could not be written at all, because the insert policy threw
-- before it could match the "tenant_id IS NULL" branch that exists
-- precisely to allow it.
--
-- The same fix is applied to the login attempt policies for the same
-- reason: a failed sign-in has no tenant, and it is the row that most
-- needs to be written.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. The actor's identity.
-- ---------------------------------------------------------------------------

ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_identity_id uuid;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'audit_logs' AND column_name = 'actor_identity_id')
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_actor_identity_fkey'
     ) THEN
    ALTER TABLE audit_logs
      ADD CONSTRAINT audit_logs_actor_identity_fkey
      FOREIGN KEY (actor_identity_id) REFERENCES identities(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS audit_logs_actor_identity_idx
  ON audit_logs (actor_identity_id);

-- Backfill: a row that has a staff id can find the identity behind it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'audit_logs' AND column_name = 'actor_identity_id')
     AND EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'audit_logs' AND column_name = 'actor_staff_id') THEN
    UPDATE audit_logs a
       SET actor_identity_id = s.identity_id
      FROM staff_users s
     WHERE a.actor_identity_id IS NULL
       AND a.actor_staff_id = s.id
       AND s.identity_id IS NOT NULL;

    RAISE NOTICE 'audit rows given an actor identity: %',
      (SELECT count(*) FROM audit_logs WHERE actor_identity_id IS NOT NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. The policies stop throwing when there is no tenant.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS audit_logs_tenant_isolation ON audit_logs;
CREATE POLICY audit_logs_tenant_isolation ON audit_logs
  FOR SELECT TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
         OR tenant_id IS NULL);

DROP POLICY IF EXISTS audit_logs_tenant_insert ON audit_logs;
CREATE POLICY audit_logs_tenant_insert ON audit_logs
  FOR INSERT TO app_user
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
              OR tenant_id IS NULL);

DROP POLICY IF EXISTS login_attempts_tenant_isolation ON login_attempts;
CREATE POLICY login_attempts_tenant_isolation ON login_attempts
  FOR SELECT TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
         OR tenant_id IS NULL);

DROP POLICY IF EXISTS login_attempts_tenant_insert ON login_attempts;
CREATE POLICY login_attempts_tenant_insert ON login_attempts
  FOR INSERT TO app_user
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
              OR tenant_id IS NULL);
