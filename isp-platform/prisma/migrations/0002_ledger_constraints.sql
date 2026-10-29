-- ---------------------------------------------------------------------------
-- Ledger constraints and tenant isolation.
--
-- The application already refuses to write an unbalanced entry. These
-- constraints are the second line of defence: they hold even if a future
-- change writes straight to the database, and they hold for the accounts
-- clerk running a manual correction at 2am.
--
-- Applied after `prisma db push`, which creates the tables and the columns.
-- ---------------------------------------------------------------------------

-- The application role. Created if missing so the migration is safe to run
-- on a database that was provisioned by hand.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'change-me-in-production';
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'insufficient privilege to create role app_user; skipping';
END $$;

-- ---------------------------------------------------------------------------
-- Ledger line constraints
-- ---------------------------------------------------------------------------

ALTER TABLE journal_lines
  DROP CONSTRAINT IF EXISTS journal_lines_one_side_only;
ALTER TABLE journal_lines
  ADD CONSTRAINT journal_lines_one_side_only
  CHECK (NOT (debit_minor > 0 AND credit_minor > 0));

ALTER TABLE journal_lines
  DROP CONSTRAINT IF EXISTS journal_lines_nonzero;
ALTER TABLE journal_lines
  ADD CONSTRAINT journal_lines_nonzero
  CHECK (debit_minor <> 0 OR credit_minor <> 0);

ALTER TABLE journal_lines
  DROP CONSTRAINT IF EXISTS journal_lines_nonnegative;
ALTER TABLE journal_lines
  ADD CONSTRAINT journal_lines_nonnegative
  CHECK (debit_minor >= 0 AND credit_minor >= 0);

-- ---------------------------------------------------------------------------
-- An entry must balance
--
-- A deferred constraint trigger, because the lines are inserted after the
-- entry and the balance is only knowable once they are all there. The check
-- runs at commit, so a multi-statement insert is fine but an unbalanced
-- entry is rejected before it can be read.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION journal_entry_must_balance()
RETURNS TRIGGER AS $$
DECLARE
  -- The variables are prefixed because a plpgsql variable named `entry_id`
  -- shadows the `entry_id` column, and `WHERE entry_id = entry_id` then
  -- compares the variable with itself instead of filtering by the parent
  -- entry. With the default variable_conflict setting that is not merely
  -- wrong, it is an error on every insert.
  v_entry_id UUID;
  total_debit BIGINT;
  total_credit BIGINT;
  line_count INT;
BEGIN
  -- On a line insert or update, check the parent entry. On an entry
  -- deletion the lines go with it and there is nothing to check.
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  v_entry_id := COALESCE(NEW.entry_id, OLD.entry_id);

  SELECT
    COALESCE(SUM(jl.debit_minor), 0),
    COALESCE(SUM(jl.credit_minor), 0),
    COUNT(*)
  INTO total_debit, total_credit, line_count
  FROM journal_lines jl
  WHERE jl.entry_id = v_entry_id;

  IF line_count = 0 THEN
    RETURN NULL;
  END IF;

  IF total_debit <> total_credit THEN
    RAISE EXCEPTION
      'journal entry % does not balance: debits % vs credits %',
      v_entry_id, total_debit, total_credit;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS journal_entry_must_balance ON journal_lines;
CREATE CONSTRAINT TRIGGER journal_entry_must_balance
AFTER INSERT OR UPDATE ON journal_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION journal_entry_must_balance();

-- ---------------------------------------------------------------------------
-- Row-level security
--
-- Every tenant-scoped table is bound to the transaction-local app.tenant_id
-- setting, which withTenant() sets. A query that forgets its WHERE clause
-- returns no rows instead of another operator's customers.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
    'customers', 'plans', 'subscriptions', 'ledger_accounts',
    'journal_entries', 'payment_intents', 'payment_events',
    'nas_devices', 'job_queue', 'usage_rollups', 'fiscal_periods',
    'staff_users', 'sessions', 'tickets', 'vouchers', 'ip_pools',
    'equipment', 'notifications', 'invoices'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = t
        AND policyname = 'tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
         WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
        t
      );
    END IF;
  END LOOP;
END $$;

-- Journal lines have no tenant column; they inherit the tenant of their
-- entry.
ALTER TABLE journal_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS journal_line_tenant_isolation ON journal_lines;
CREATE POLICY journal_line_tenant_isolation ON journal_lines
  USING (
    EXISTS (
      SELECT 1 FROM journal_entries e
      WHERE e.id = journal_lines.entry_id
        AND e.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM journal_entries e
      WHERE e.id = journal_lines.entry_id
        AND e.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  );

-- Grant the application role access to the schema and the tables. The role
-- is deliberately not a superuser, so the policies above actually apply.
GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
