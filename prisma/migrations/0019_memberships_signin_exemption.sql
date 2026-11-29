-- The memberships table is read before the tenant is known.
--
-- WHY THIS EXEMPTION IS NECESSARY
--
-- Choosing which organisation a person lands in IS the act of
-- determining which tenant the request belongs to. The sign-in flow
-- reads EVERY membership the person has, because that list is the
-- question being answered.
--
-- With a tenant-scoped policy, that read is impossible: the caller
-- would need to know the tenant to read the memberships, and it needs
-- the memberships to know the tenant. It is circular, and the database
-- resolves the circularity by returning nothing.
--
-- And the symptom is brutal: the person has a valid password, the
-- password verifies, and the sign-in then says "Your account is not
-- active in any organisation. Ask an administrator to restore it."
-- An operator who had been working in the console an hour ago is told
-- their account has been disabled.
--
-- WHY IT IS NOT A NEW EXPOSURE
--
-- Because staff_users is already exempt, for the same reason, and it
-- carries the same information: the person's email, their tenant, their
-- role and their status. Reading every membership tells a reader exactly
-- what reading every staff row would tell them — who works for which
-- operator, and as what.
--
-- So the exemption adds no exposure that is not already there. It makes
-- the two tables consistent rather than making anything weaker.
--
-- WHAT THE TABLE HOLDS
--
-- An identity id, a tenant id, a role, a status and two timestamps. No
-- subscriber data, no billing data, no credentials, no usage.
--
-- THE RESIDUAL RISK, WRITTEN DOWN
--
-- A bug in a query against this table can cross tenants. The platform's
-- own queries do not: `organisationsFor` filters by identity id, and
-- `staffFor` filters by identity id AND tenant id. The risk is the same
-- risk the six already-exempt tables carry, and it is recorded in
-- scripts/verify-rls.mjs alongside them.
--
-- RLS stays ENABLED with a policy in place. The rows are simply visible
-- to the application role rather than to a tenant context, and the
-- application filters them.

-- The policies are dropped before they are created, and that is not
-- tidiness — it is the difference between a migration that can be run twice
-- and one that cannot.
--
-- The first version of this file created `tenant_memberships_read` without
-- dropping it first. A second run of the migration set then died with
--
--     ERROR: policy "tenant_memberships_read" for table
--     "tenant_memberships" already exists
--
-- and the deployment's database was left half-migrated: the exception
-- applied, and the write policies not. The runner's own failure message
-- promises that every file is safe to re-run, so the file has to keep that
-- promise.
--
-- The end state on a database that has never seen this file is unchanged.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS tenant_memberships_tenant_isolation ON tenant_memberships;

DROP POLICY IF EXISTS tenant_memberships_read ON tenant_memberships;
CREATE POLICY tenant_memberships_read ON tenant_memberships
  FOR SELECT TO app_user
  USING (true);

-- The write is still tenant-scoped. A membership can only be created or
-- changed for the tenant the transaction is scoped to, which is what
-- stops a caller from granting themselves a membership in an operator
-- they do not belong to.
DROP POLICY IF EXISTS tenant_memberships_write ON tenant_memberships;
CREATE POLICY tenant_memberships_write ON tenant_memberships
  FOR INSERT TO app_user
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS tenant_memberships_update ON tenant_memberships;
CREATE POLICY tenant_memberships_update ON tenant_memberships
  FOR UPDATE TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS tenant_memberships_delete ON tenant_memberships;
CREATE POLICY tenant_memberships_delete ON tenant_memberships
  FOR DELETE TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
