-- 0062_assign_platform_subscriptions.sql
--
-- Every existing workspace receives an explicit Starter subscription record
-- linked to the published Starter v1 catalogue entry. Its existing trial
-- dates remain authoritative; expired trials are resolved as expired by the
-- subscription resolver rather than being represented as paid subscriptions.
--
-- This does not suspend or alter ISP customer subscriptions or network access.

INSERT INTO platform_subscriptions (
  id,
  tenant_id,
  plan_version_id,
  status,
  activated_at,
  current_period_start,
  current_period_end,
  cancel_at_period_end,
  created_at,
  updated_at
)
SELECT
  gen_random_uuid(),
  trial.tenant_id,
  plan.id,
  'trialing',
  trial.started_at,
  trial.started_at,
  trial.ends_at,
  false,
  now(),
  now()
FROM platform_trials AS trial
JOIN platform_plan_versions AS plan
  ON plan.code = 'starter'
 AND plan.version = 1
 AND plan.status = 'active'
WHERE NOT EXISTS (
  SELECT 1
  FROM platform_subscriptions AS existing
  WHERE existing.tenant_id = trial.tenant_id
    AND existing.status IN ('pending', 'trialing', 'active', 'past_due')
);
