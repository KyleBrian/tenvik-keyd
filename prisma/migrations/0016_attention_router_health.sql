-- The router health state, on the attention centre.
--
-- WHY THIS IS A NEW MIGRATION RATHER THAN A CHANGE TO 0012
--
-- Because 0012 has already run on some databases, and a migration that has
-- run is a promise. Changing it would leave the deployed databases with the
-- old function and the new code expecting the new one.
--
-- WHY THE ROUTER IS STILL LISTED WHEN IT CANNOT BE REACHED
--
-- The operator said it plainly: "we can't obviously access the MikroTik,
-- unless we are connected."
--
-- So a router that is registered and not answering is a router that is
-- OFFLINE, and it is an item on the action centre. The alternative —
-- reporting it as missing — would make "the router at Utawala has gone
-- down" and "there is no router at Utawala" indistinguishable, and they
-- need different people to fix them.
--
-- The state is the column on nas_devices, written by the probe. Reading
-- it here is a column read rather than a scan of the health history, so
-- the action centre does not get slower as the history grows.
--
-- The severity is "bad" rather than "warn" because a router that is down
-- takes a whole site with it. Every subscriber behind that router is
-- offline, and the number of them is the measure of the damage.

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

  SELECT 'routers_offline'::text,
         'Routers that have stopped answering'::text,
         'bad'::text,
         count(*)::int,
         0::bigint
    FROM nas_devices d
   WHERE d.tenant_id = p_tenant
     AND d.health_status = 'offline'

  UNION ALL

  SELECT 'vouchers_expiring'::text,
         'Vouchers still unsold, expiring within seven days'::text,
         'warn'::text,
         count(*)::int,
         0::bigint
    FROM vouchers v
   WHERE v.tenant_id = p_tenant
     AND v.status = 'unused'
     AND v.expires_at IS NOT NULL
     AND v.expires_at <= now() + interval '7 days'
$$;
