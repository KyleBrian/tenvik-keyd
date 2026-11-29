-- ---------------------------------------------------------------------------
-- api_keys cannot be forced, for exactly the reason sessions cannot.
--
-- WHAT WAS WRONG
--
-- `api_keys` was created with every other tenant-scoped table and inherited
-- `FORCE ROW LEVEL SECURITY` from 0010. That is right for business data and
-- wrong for this table, and nothing noticed because nothing ever read it.
--
-- The first time an API key was actually verified, the lookup was:
--
--     SELECT ... FROM api_keys WHERE hash = <sha256 of the bearer token>
--
-- and it returned NO ROWS. Not because the key was invalid — because a
-- FORCEd policy binds every row to `app.tenant_id`, and at that moment there
-- is no `app.tenant_id`, because the tenant is a property of the row being
-- looked up. Every API request would have been rejected with "that key is not
-- recognised", including valid ones, and the cause would have looked like a
-- hashing bug.
--
-- It is the same circularity the platform already documents for `sessions`,
-- `staff_users`, `password_reset_tokens` and `site_collectors`: the token IS
-- the thing that identifies the tenant, so a policy that requires the tenant
-- to read the token can never be satisfied. This table was simply never
-- exercised, so the circularity was never discovered — which is the general
-- lesson, and the reason a table with no reader is a table with no test.
--
-- THE FIX, AND THE RISK
--
-- `NO FORCE` keeps RLS enabled and keeps the policy in place, but stops it
-- applying to the table's owner, which is the role the application connects
-- as. The application therefore filters by tenant itself.
--
-- The residual risk is real: a query against `api_keys` with no WHERE clause
-- would cross tenants. It is mitigated by requiring an explicit tenant
-- predicate in every query in lib/api-keys.ts and in the console endpoint,
-- and it is written down here rather than hidden. The table holds a key
-- hash, a name, a prefix and a scope list — no customer data — which is why
-- it is an acceptable member of this exemption set.
--
-- Safe to run twice: every statement is idempotent.
-- ---------------------------------------------------------------------------

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys NO FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON api_keys;
CREATE POLICY tenant_isolation ON api_keys
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON api_keys TO app_user;

-- The lookup path. A key is found by the hash of the bearer token, which is
-- the only column an unauthenticated request can search by.
CREATE INDEX IF NOT EXISTS api_keys_hash_idx ON api_keys (hash);
CREATE INDEX IF NOT EXISTS api_keys_tenant_active_idx ON api_keys (tenant_id, is_active);
