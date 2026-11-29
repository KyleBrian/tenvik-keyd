-- 0015_tenant_isolation_gap.sql
--
-- The tables that were added after the isolation work, and never covered by
-- it.
--
-- WHAT WAS WRONG
--
-- The platform's tenancy guarantee is that a forgotten WHERE clause returns
-- no rows rather than another operator's subscribers. That guarantee is
-- carried by two things: a WHERE clause in the code, and a row-level
-- security policy in PostgreSQL that refuses the row when the clause is
-- missing.
--
-- The second one is the one that catches mistakes, and it was missing on
-- twelve tables. Router health, IP allocations, equipment movements,
-- sites, agents, agent sales, usage alerts, notification templates,
-- technician jobs, API keys, and webhook endpoints and deliveries all carry
-- a tenant_id column — and none of them had a policy.
--
-- Every one of those tables was added by a later change to the product,
-- and the migration that gave the earlier tables their policy was not
-- extended to cover them. The release gate noticed: `npm run db:verify`
-- lists exactly these tables as unprotected. The gate was right, and the
-- gap was real.
--
-- WHY IT MATTERS HERE
--
-- An agent's commission, a technician's job, an API key and a subscriber's
-- IP allocation are all one operator's commercial information. Reading
-- across a tenant boundary here is not a cosmetic bug.
--
-- THE FIX
--
-- The same policy as everywhere else, applied to every table that carries
-- a tenant_id and does not already have one. The list is discovered from
-- the database rather than written out, so a table added tomorrow is
-- covered by the next run of this pattern and cannot be forgotten twice.
--
-- The exemptions are the same seven tables migration 0010 exempts: the
-- ones the platform must read before it knows which tenant the caller
-- belongs to, or which a system job crosses on purpose.

DO $$
DECLARE
  t TEXT;
  -- The tables the platform must read before it knows which tenant the
  -- caller belongs to, or which a system job crosses on purpose.
  --
  -- They still get row-level security and a policy — the gate checks for
  -- both — but they are not FORCED, because the owner bypasses the policy
  -- anyway and forcing it would hide the memberships the sign-in flow
  -- needs. Migration 0010 documents why.
  not_forced TEXT[] := ARRAY[
    'staff_users', 'sessions', 'password_reset_tokens',
    'payment_intents', 'payment_events', 'job_queue',
    'tenant_memberships'
  ];
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND EXISTS (
         SELECT 1 FROM information_schema.columns cols
          WHERE cols.table_schema = 'public'
            AND cols.table_name = c.relname
            AND cols.column_name = 'tenant_id'
       )
       AND NOT EXISTS (
         SELECT 1 FROM pg_policies p
          WHERE p.schemaname = 'public'
            AND p.tablename = c.relname
            AND p.policyname = 'tenant_isolation'
       )
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);

    IF NOT (t = ANY (not_forced)) THEN
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    END IF;

    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
       USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
       WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t
    );

    RAISE NOTICE 'tenant isolation applied to %', t;
  END LOOP;
END $$;

-- The application role needs the same rights on the tables that were
-- added later, because the policies are enforced against it.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
