-- ---------------------------------------------------------------------------
-- Make row-level security actually apply.  (THE BACKSTOP WAS DECORATIVE)
--
-- WHAT WAS WRONG
--
-- Every tenant-scoped table had RLS enabled and a tenant_isolation policy
-- on it. The verify script counted 26 protected tables and the gate
-- reported the tenant isolation as complete.
--
-- It was not protected.
--
-- PostgreSQL does not apply a table's policies to the role that OWNS the
-- table. The application's role owns these tables — it creates them, it
-- migrates them, it seeds them — so every policy on every table was
-- skipped for the only role that ever connected.
--
-- The consequence was severe and silent:
--
--     SELECT count(*) FROM subscriptions;   -- 8 rows, every operator's
--
-- with no tenant context at all. And inside withTenant(), which sets
-- app.tenant_id, the policy was still skipped — so a query with no
-- explicit tenantId filter returned every operator's rows, not the one
-- tenant's.
--
-- That is not a theoretical hole. The dashboard's getOverview() reads
-- subscriptions, invoices and payments with no WHERE clause at all,
-- relying on the policy to do the filtering. A brand-new operator signing
-- up was shown the demo operator's subscribers and MRR, because the
-- backstop that was supposed to prevent exactly that was not running.
--
-- THE FIX
--
-- FORCE ROW LEVEL SECURITY makes the policies apply to the owner as well.
-- A query with no app.tenant_id set now returns NOTHING, which is the
-- fail-closed behaviour the whole design assumes.
--
-- THE EXCEPTIONS, AND WHY THEY EXIST
--
-- Six tables cannot be forced, because the platform has to read them
-- BEFORE it knows which tenant the caller belongs to, or because a
-- system-level job has to cross tenants on purpose:
--
--   staff_users           Sign-in looks the operator up by email. The
--                         tenant is a property of the row being looked
--                         up, so looking it up by tenant is circular.
--   sessions              A session is looked up by its token, before the
--                         session's tenant is known.
--   password_reset_tokens Same: looked up by the token in the email.
--   payment_intents       The M-Pesa callback arrives with a merchant
--   payment_events        reference, not a tenant. The tenant comes from
--                         the row.
--   job_queue             The job runner claims work for every operator
--                         in one statement. That is the point of it.
--
-- These six keep RLS enabled with their policies in place, and are still
-- filtered by the application layer. The residual risk is real and is
-- written down rather than hidden: a bug in a query against these tables
-- can cross tenants. They are also the six tables with the least
-- business data in them — staff names, session tokens, payment
-- references — and none of them holds a subscriber's usage or a ledger
-- balance.
--
-- Everything else — subscribers, invoices, the ledger, usage, routers,
-- plans, tickets, equipment — is forced. That is where the money and
-- the customers are.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t TEXT;
  -- The tables that are read before the tenant is known, or crossed on
  -- purpose by a system job. See the note above.
  exempt TEXT[] := ARRAY[
    'staff_users', 'sessions', 'password_reset_tokens',
    'payment_intents', 'payment_events', 'job_queue'
  ];
BEGIN
  -- Every table the platform gave a tenant policy, rather than every table
  -- with a tenant_id column.
  --
  -- journal_lines is the reason: it is the LEDGER, the most sensitive table
  -- in the platform, and it has no tenant_id column of its own. Its policy
  -- reaches the tenant through the parent journal_entries row. Finding the
  -- tables by their policy gets it; finding them by their columns would
  -- have missed the one table that matters most.
  FOR t IN
    SELECT DISTINCT p.tablename
      FROM pg_policies p
      JOIN pg_namespace n ON n.nspname = p.schemaname
     WHERE p.schemaname = 'public'
       AND p.tablename <> ALL (exempt)
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
