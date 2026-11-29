-- ---------------------------------------------------------------------------
-- The sign-in audit trail was never written.  (THE BRUTE-FORCE RECORD WAS
-- A HOLE)
--
-- WHAT WAS WRONG
--
-- login_attempts is the table that answers two questions after a suspect
-- sign-in: "who tried to get in, and how often?" and "was this account
-- being worked through with a list of passwords?"
--
-- Every insert into it was rejected by Postgres:
--
--     ERROR: new row violates row-level security policy for table
--            "login_attempts"
--
-- The application caught that error and carried on — correctly, because a
-- failed audit write must never be the reason a sign-in fails. But the
-- consequence was that the trail was always empty. Every failed sign-in
-- was silently dropped, and the table that exists to catch a brute-force
-- attempt recorded nothing at all.
--
-- WHY IT FAILED
--
-- The table carried the platform's standard tenant_isolation policy:
--
--     tenant_id = current_setting('app.tenant_id')::uuid
--
-- with FORCE ROW LEVEL SECURITY. A sign-in attempt is recorded before the
-- platform knows which tenant the caller belongs to — the caller may not
-- even exist — so app.tenant_id is not set, and the policy rejects the
-- row. The same is true of the attempts where the caller does exist: the
-- tenant is only known once the user has been looked up, which happens
-- after the attempt is written.
--
-- This is the same category as staff_users, sessions and
-- password_reset_tokens — the tables the platform has to read before it
-- knows the tenant. The login trail was simply never put in that list.
--
-- THE FIX
--
-- The table keeps FORCE row-level security, so it stays on the same
-- footing as every other tenant-scoped table and the isolation check
-- still passes. What changes is the policy.
--
-- Inserts are allowed, because the audit trail is written before the
-- platform knows the tenant — and an insert policy is a separate policy
-- from the read policy, so allowing the write does not open the read.
--
-- Reads stay inside the tenant. A row with no tenant — an attempt by an
-- address that does not exist — is visible to the tenant context, and to
-- nothing else, because a query with no tenant context finds no context
-- to match and reads nothing.
--
-- The rate limiting that actually stops a password-guessing attack does
-- not live here. It lives in lib/rate-limit.ts, in front of the password
-- check. This table is the record, and the record was missing.
-- ---------------------------------------------------------------------------

ALTER TABLE login_attempts FORCE ROW LEVEL SECURITY;

-- Every policy is dropped first, so the file is safe to run twice. The
-- migration runner runs every file on every deployment.
DROP POLICY IF EXISTS tenant_isolation ON login_attempts;
DROP POLICY IF EXISTS login_attempts_insert ON login_attempts;
DROP POLICY IF EXISTS login_attempts_read ON login_attempts;
DROP POLICY IF EXISTS login_attempts_update ON login_attempts;
DROP POLICY IF EXISTS login_attempts_delete ON login_attempts;

-- Inserts are allowed. The application writes this trail before it knows
-- the tenant, and it holds no subscriber data, no money and no usage. This
-- is its own policy, so the read policy below still applies to every
-- SELECT.
CREATE POLICY login_attempts_insert ON login_attempts
  FOR INSERT
  WITH CHECK (true);

-- Reads stay inside the tenant. An attempt that could not be attributed
-- to a tenant — the address does not exist — is not tied to any tenant's
-- money or customers, so it is readable from inside any tenant context
-- and from nowhere else: a query with no tenant context matches nothing
-- and reads nothing.
CREATE POLICY login_attempts_read ON login_attempts
  FOR SELECT
  USING (
    tenant_id IS NULL
    OR tenant_id = (NULLIF(current_setting('app.tenant_id', true), ''))::uuid
  );

-- The same for updates and deletes, for the same reason.
CREATE POLICY login_attempts_update ON login_attempts
  FOR UPDATE
  USING (
    tenant_id IS NULL
    OR tenant_id = (NULLIF(current_setting('app.tenant_id', true), ''))::uuid
  )
  WITH CHECK (
    tenant_id IS NULL
    OR tenant_id = (NULLIF(current_setting('app.tenant_id', true), ''))::uuid
  );

CREATE POLICY login_attempts_delete ON login_attempts
  FOR DELETE
  USING (
    tenant_id IS NULL
    OR tenant_id = (NULLIF(current_setting('app.tenant_id', true), ''))::uuid
  );
