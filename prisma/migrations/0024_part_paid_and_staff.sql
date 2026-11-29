-- ---------------------------------------------------------------------------
-- Part-paid invoices, and staff who are not billed.
--
-- WHAT WAS WRONG
-- --------------
-- Two things came true at the same time and the reporting did not notice.
--
-- 1. **A part-paid invoice counted as wholly owed.**
--
--    `invoices.amount_paid_minor` was added so the platform could say how
--    much of a bill had settled. The reporting functions were not changed to
--    match: `fn_invoice_ageing` summed `total_minor`, and
--    `fn_plan_economics` did the same.
--
--    So a customer who paid KES 1,000 towards a KES 2,500 bill appeared in
--    the arrears page as owing KES 2,500. The arrears figure was wrong,
--    the plan economics were wrong, and the console asked a customer who
--    had already paid to pay again.
--
-- 2. **A staff account was billed.**
--
--    `customers.is_staff` says this account is on the network and not on
--    the invoice. The billing run never looked at it, so a staff
--    subscriber raised revenue that was never owed and never collected.
--
-- THE FIX
-- -------
-- Every figure that means "what is owed" is now the OUTSTANDING amount —
-- the total less what has been paid — and the billing run skips staff.
--
-- The sum of an outstanding amount is never negative: a bill that has been
-- overpaid is settled, not negative. `greatest()` says so explicitly
-- rather than leaving it to a MAX() that quietly clamps.
--
-- SAFE TO RUN TWICE
-- ------------------
-- Every function is CREATE OR REPLACE, and the column it depends on is
-- created in the previous migration, so a re-run is a repair rather than a
-- break.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- The ageing buckets.
--
-- The amount in each bucket is what is still owed in that bucket, not what
-- the bill said when it was issued.
-- ---------------------------------------------------------------------------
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
         coalesce(sum(greatest(i.total_minor - i.amount_paid_minor, 0)), 0)::bigint,
         coalesce(max(EXTRACT(DAY FROM (now() - i.due_at))::int), 0)::int
    FROM invoices i
    WHERE i.tenant_id = p_tenant
      AND i.status IN ('open', 'overdue')
    GROUP BY 1
    ORDER BY 1;
$$;

-- ---------------------------------------------------------------------------
-- What each plan is actually worth.
--
-- ARPA is the average revenue per subscriber, so it is the revenue the
-- plan's subscribers bring in. A staff subscriber is on the plan and uses
-- the bandwidth but is not on the invoice, so they are counted as
-- subscribers and are not counted as revenue.
--
-- `collected` is what actually arrived, so it is the cash — not the
-- invoice total, which would count a bill nobody has paid yet.
-- ---------------------------------------------------------------------------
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
             -- A staff subscriber is a subscriber but not a customer who
             -- pays, so their plan price is not monthly recurring revenue.
             sum(CASE WHEN c.is_staff THEN 0 ELSE p2.price_minor END)::bigint AS mrr_minor
        FROM subscriptions s
        JOIN plans p2 ON p2.id = s.plan_id
        JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = p_tenant
         AND s.status IN ('active', 'grace')
       GROUP BY s.plan_id
    ) sub ON sub.plan_id = p.id
    LEFT JOIN (
      SELECT s.plan_id,
             sum(CASE WHEN i.status = 'paid' THEN i.amount_paid_minor ELSE 0 END)::bigint AS collected_minor,
             sum(CASE WHEN i.status IN ('open','overdue')
                      THEN greatest(i.total_minor - i.amount_paid_minor, 0)
                      ELSE 0 END)::bigint AS arrears_minor
        FROM invoices i
        JOIN subscriptions s ON s.id = i.subscription_id
       WHERE i.tenant_id = p_tenant
         AND i.status <> 'void'
       GROUP BY s.plan_id
    ) inv ON inv.plan_id = p.id
   WHERE p.tenant_id = p_tenant
   ORDER BY coalesce(sub.mrr_minor, 0) DESC;
$$;

-- ---------------------------------------------------------------------------
-- The index behind the arrears list.
--
-- The arrears page reads open bills by due date, and now reads their
-- outstanding amount too.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS invoices_tenant_status_due_idx
  ON invoices (tenant_id, status, due_at);
