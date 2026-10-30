-- 0012_console_features.sql
--
-- The six questions the operator console asks on every page load, answered
-- in the database rather than assembled in the application.
--
-- WHY FUNCTIONS AND NOT VIEWS
--
-- A Postgres view runs with the privileges of its owner, so a view over a
-- table with row-level security can hand back rows the querying role is not
-- allowed to see. The `security_invoker` option that fixes this only exists
-- from Postgres 15. A SECURITY INVOKER function has no such version
-- requirement: it runs as the caller, so the RLS policies on the tables
-- underneath are applied exactly as they are for any other query.
--
-- That matters here more than usual. This platform's tenancy guarantee is
-- that a forgotten WHERE clause returns no rows rather than another
-- operator's subscribers. A view that quietly bypassed the policies would
-- undo the whole of migration 0010.
--
-- Every function below takes the tenant explicitly as well, so the tenant
-- filter is enforced twice: once by the policy, once by the query.

-- ---------------------------------------------------------------------------
-- 1. Dunning actions
--
-- When the platform sends a reminder, suspends a service, or writes a debt
-- off, that decision belongs in the record. Without this table the arrears
-- screen can say what is owed but not what was done about it, and "we sent
-- a notice" is not something an operator can evidence.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dunning_actions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id   uuid REFERENCES invoices(id) ON DELETE CASCADE,
  customer_id  uuid REFERENCES customers(id) ON DELETE CASCADE,

  -- reminder | suspend | escalate | write_off | paid | waived
  action       text NOT NULL,
  -- sms | email | whatsapp | manual
  channel      text NOT NULL DEFAULT 'sms',
  -- sent | delivered | failed | skipped
  outcome      text NOT NULL DEFAULT 'sent',

  amount_minor bigint NOT NULL DEFAULT 0,
  note         text,
  sent_at      timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dunning_actions_tenant_sent_idx
  ON dunning_actions (tenant_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS dunning_actions_tenant_invoice_idx
  ON dunning_actions (tenant_id, invoice_id);

ALTER TABLE dunning_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dunning_actions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dunning_actions_tenant_isolation ON dunning_actions;
CREATE POLICY dunning_actions_tenant_isolation ON dunning_actions
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- ---------------------------------------------------------------------------
-- 2. Provisioning state
--
-- `radius_provisions` recorded what to send and whether it was applied, but
-- not what happened when it did not. A subscriber whose provisioning failed
-- is a subscriber who cannot connect, and they will phone you about it, and
-- the platform had no way to tell them apart from a subscriber whose
-- password simply was not accepted.
-- ---------------------------------------------------------------------------

ALTER TABLE radius_provisions
  ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'pending';
ALTER TABLE radius_provisions
  ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE radius_provisions
  ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS radius_provisions_tenant_state_idx
  ON radius_provisions (tenant_id, state);

-- ---------------------------------------------------------------------------
-- 3. The six questions
-- ---------------------------------------------------------------------------

-- Q1. What needs a human today?
--
-- One row per kind of trouble, with the count and, where money is involved,
-- the amount. The console's attention centre reads this and nothing else, so
-- the home page costs one query.
--
CREATE OR REPLACE FUNCTION fn_attention_summary(p_tenant uuid)
RETURNS TABLE (
  kind         text,
  label        text,
  severity     text,
  item_count   int,
  amount_minor bigint
)
LANGUAGE sql
SECURITY INVOKER
STABLE
AS $$
  SELECT 'unpaid_overdue'::text,
         'Invoices past their due date'::text,
         'warn'::text,
         count(*)::int,
         coalesce(sum(i.total_minor), 0)::bigint
    FROM invoices i
   WHERE i.tenant_id = p_tenant
     AND i.status IN ('open', 'overdue')
     AND i.due_at < now()

  UNION ALL

  SELECT 'payment_failed'::text,
         'Payments that did not go through'::text,
         'warn'::text,
         count(*)::int,
         coalesce(sum(p.amount_minor), 0)::bigint
    FROM payment_intents p
   WHERE p.tenant_id = p_tenant
     AND p.status = 'failed'

  UNION ALL

  SELECT 'provisioning_failed'::text,
         'Subscribers whose network setup failed'::text,
         'bad'::text,
         count(*)::int,
         0::bigint
    FROM radius_provisions rp
   WHERE rp.tenant_id = p_tenant
     AND rp.state = 'failed'

  UNION ALL

  SELECT 'provisioning_pending'::text,
         'Subscribers not yet set up on the network'::text,
         'warn'::text,
         count(*)::int,
         0::bigint
    FROM radius_provisions rp
   WHERE rp.tenant_id = p_tenant
     AND rp.state = 'pending'

  UNION ALL

  SELECT 'trials_ending'::text,
         'Trials ending within three days'::text,
         'warn'::text,
         count(*)::int,
         0::bigint
    FROM subscriptions s
   WHERE s.tenant_id = p_tenant
     AND s.is_trial
     AND s.trial_ends_at <= now() + interval '3 days'

  UNION ALL

  SELECT 'unmatched_callbacks'::text,
         'Payments received with no matching invoice'::text,
         'bad'::text,
         count(*)::int,
         coalesce(sum(p.amount_minor), 0)::bigint
    FROM payment_intents p
   WHERE p.tenant_id = p_tenant
     AND p.status = 'success'
     AND NOT EXISTS (
           SELECT 1 FROM payment_events e
            WHERE e.tenant_id = p_tenant
              AND e.payment_intent_id = p.id
         )

  UNION ALL

  SELECT 'vouchers_expiring'::text,
         'Vouchers still unsold, expiring within seven days'::text,
         'warn'::text,
         count(*)::int,
         0::bigint
    FROM vouchers v
   WHERE v.tenant_id = p_tenant
     AND v.status = 'unused'
     AND v.expires_at <= now() + interval '7 days';
$$;

-- Q2. How old is the money owed?
--
-- Four buckets, because "KES 400,000 is overdue" is not something an
-- operator can act on and "KES 120,000 is between 31 and 60 days old" is.
--
CREATE OR REPLACE FUNCTION fn_invoice_ageing(p_tenant uuid)
RETURNS TABLE (
  bucket        text,
  invoice_count int,
  amount_minor  bigint,
  oldest_days   int
)
LANGUAGE sql
SECURITY INVOKER
STABLE
AS $$
  SELECT CASE
           WHEN i.due_at > now() THEN 'not_due'
           WHEN now() - i.due_at <= interval '30 days' THEN 'd1_30'
           WHEN now() - i.due_at <= interval '60 days' THEN 'd31_60'
           WHEN now() - i.due_at <= interval '90 days' THEN 'd61_90'
           ELSE 'd90_plus'
         END::text,
         count(*)::int,
         coalesce(sum(i.total_minor), 0)::bigint,
         coalesce(max(EXTRACT(DAY FROM (now() - i.due_at))::int), 0)::int
    FROM invoices i
   WHERE i.tenant_id = p_tenant
     AND i.status IN ('open', 'overdue')
   GROUP BY 1
   ORDER BY 1;
$$;

-- Q3. What is each plan actually worth?
--
-- Committed revenue is what the subscribers on a plan owe this period.
-- Collected is what actually arrived. The gap between them is the plan's
-- problem, and it is the number that tells an operator which plan to fix.
--
CREATE OR REPLACE FUNCTION fn_plan_economics(p_tenant uuid)
RETURNS TABLE (
  plan_id         uuid,
  plan_name       text,
  subscriber_count int,
  mrr_minor       bigint,
  collected_minor bigint,
  arpa_minor      bigint,
  arrears_minor   bigint
)
LANGUAGE sql
SECURITY INVOKER
STABLE
AS $$
  SELECT p.id,
         p.name,
         coalesce(sub.subscribers, 0)::int,
         coalesce(sub.mrr_minor, 0)::bigint,
         coalesce(inv.collected_minor, 0)::bigint,
         CASE WHEN coalesce(sub.subscribers, 0) = 0 THEN 0::bigint
              ELSE (coalesce(sub.mrr_minor, 0) / sub.subscribers)::bigint END,
         coalesce(inv.arrears_minor, 0)::bigint
    FROM plans p
    LEFT JOIN (
      SELECT s.plan_id,
             count(*)::int AS subscribers,
             sum(p2.price_minor)::bigint AS mrr_minor
        FROM subscriptions s
        JOIN plans p2 ON p2.id = s.plan_id
       WHERE s.tenant_id = p_tenant
         AND s.status IN ('active', 'grace')
       GROUP BY s.plan_id
    ) sub ON sub.plan_id = p.id
    LEFT JOIN (
      SELECT s.plan_id,
             sum(CASE WHEN i.status = 'paid' THEN i.total_minor ELSE 0 END)::bigint AS collected_minor,
             sum(CASE WHEN i.status IN ('open','overdue') THEN i.total_minor ELSE 0 END)::bigint AS arrears_minor
        FROM invoices i
        JOIN subscriptions s ON s.id = i.subscription_id
       WHERE i.tenant_id = p_tenant
         AND i.status <> 'void'
       GROUP BY s.plan_id
    ) inv ON inv.plan_id = p.id
   WHERE p.tenant_id = p_tenant
   ORDER BY coalesce(sub.mrr_minor, 0) DESC;
$$;

-- Q4. How many subscribers cannot connect?
--
CREATE OR REPLACE FUNCTION fn_provisioning_health(p_tenant uuid)
RETURNS TABLE (
  state      text,
  item_count int,
  oldest_days int
)
LANGUAGE sql
SECURITY INVOKER
STABLE
AS $$
  SELECT rp.state::text,
         count(*)::int,
         coalesce(max(EXTRACT(DAY FROM (now() - rp.created_at))::int), 0)::int
    FROM radius_provisions rp
   WHERE rp.tenant_id = p_tenant
   GROUP BY rp.state
   ORDER BY rp.state;
$$;

-- Q5. Does every shilling that arrived get accounted for?
--
-- A payment with no event, or an event with no payment, is money that cannot
-- be explained to a customer who says they paid.
--
CREATE OR REPLACE FUNCTION fn_payment_reconciliation(p_tenant uuid)
RETURNS TABLE (
  bucket       text,
  item_count   int,
  amount_minor bigint
)
LANGUAGE sql
SECURITY INVOKER
STABLE
AS $$
  SELECT 'settled'::text, count(*)::int, coalesce(sum(p.amount_minor), 0)::bigint
    FROM payment_intents p
   WHERE p.tenant_id = p_tenant AND p.status = 'success'

  UNION ALL

  SELECT 'pending'::text, count(*)::int, coalesce(sum(p.amount_minor), 0)::bigint
    FROM payment_intents p
   WHERE p.tenant_id = p_tenant AND p.status IN ('initiated', 'pending')

  UNION ALL

  SELECT 'failed'::text, count(*)::int, coalesce(sum(p.amount_minor), 0)::bigint
    FROM payment_intents p
   WHERE p.tenant_id = p_tenant AND p.status = 'failed'

  UNION ALL

  SELECT 'event_without_intent'::text, count(*)::int, 0::bigint
    FROM payment_events e
   WHERE e.tenant_id = p_tenant AND e.payment_intent_id IS NULL

  UNION ALL

  SELECT 'intent_without_event'::text, count(*)::int, coalesce(sum(p.amount_minor), 0)::bigint
    FROM payment_intents p
   WHERE p.tenant_id = p_tenant
     AND p.status = 'success'
     AND NOT EXISTS (
           SELECT 1 FROM payment_events e
            WHERE e.tenant_id = p_tenant AND e.payment_intent_id = p.id
         );
$$;

-- Q6. How are the vouchers selling?
--
CREATE OR REPLACE FUNCTION fn_voucher_sales(p_tenant uuid)
RETURNS TABLE (
  bucket        text,
  item_count    int,
  amount_minor  bigint
)
LANGUAGE sql
SECURITY INVOKER
STABLE
AS $$
  SELECT v.status::text,
         count(*)::int,
         coalesce(sum(v.price_minor), 0)::bigint
    FROM vouchers v
   WHERE v.tenant_id = p_tenant
   GROUP BY v.status
   ORDER BY v.status;
$$;
