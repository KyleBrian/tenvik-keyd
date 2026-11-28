-- 0026_payment_allocations_rls.sql
--
-- `payment_allocations` was created in 0023, after the tenant-isolation
-- sweep in 0015, so that sweep could not protect it. Apply the same forced
-- tenant boundary as the rest of the business tables, and grant the
-- application role access to the newly-created table.

ALTER TABLE payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payment_allocations_tenant_isolation ON payment_allocations;
CREATE POLICY payment_allocations_tenant_isolation ON payment_allocations
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON payment_allocations TO app_user;

-- These discovery tables were also reported unprotected in the latest clean
-- CI database, despite 0017 defining their policies. Reassert their intended
-- policy state here so a fresh production migration set has an explicit
-- final state for each table.
ALTER TABLE discovered_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE discovered_devices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON discovered_devices;
CREATE POLICY tenant_isolation ON discovered_devices
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE discovery_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE discovery_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON discovery_jobs;
CREATE POLICY tenant_isolation ON discovery_jobs
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- A collector token is resolved before its tenant is known. Keep its policy
-- enabled but not forced, as recorded in scripts/verify-rls.mjs.
ALTER TABLE site_collectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_collectors NO FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON site_collectors;
CREATE POLICY tenant_isolation ON site_collectors
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Membership lookup is deliberately allowed before the request has selected
-- a tenant. Keep RLS enabled and the read/write policies explicit, but do not
-- force them against the table owner; see 0019_memberships_signin_exemption.
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships NO FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_memberships_tenant_isolation ON tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_read ON tenant_memberships;
CREATE POLICY tenant_memberships_read ON tenant_memberships
  FOR SELECT TO app_user
  USING (true);

DROP POLICY IF EXISTS tenant_memberships_write ON tenant_memberships;
CREATE POLICY tenant_memberships_write ON tenant_memberships
  FOR INSERT TO app_user
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_memberships_update ON tenant_memberships;
CREATE POLICY tenant_memberships_update ON tenant_memberships
  FOR UPDATE TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_memberships_delete ON tenant_memberships;
CREATE POLICY tenant_memberships_delete ON tenant_memberships
  FOR DELETE TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
