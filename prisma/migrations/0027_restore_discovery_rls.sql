-- 0027_restore_discovery_rls.sql
--
-- Migration 0017 defines RLS for these discovery tables, but clean CI
-- databases still showed them without RLS after the full migration set ran.
-- Reassert their intended policy state in a later, checksum-safe migration.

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

-- The collector token is looked up before the tenant is known. Its policy
-- remains enabled but unforced, matching the exception in verify-rls.mjs.
ALTER TABLE site_collectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_collectors NO FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON site_collectors;
CREATE POLICY tenant_isolation ON site_collectors
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON discovered_devices TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON discovery_jobs TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON site_collectors TO app_user;
