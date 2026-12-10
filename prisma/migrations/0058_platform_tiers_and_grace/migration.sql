-- 0058_platform_tiers_and_grace.sql
--
-- Two things:
--
--   1. The commercial plan catalogue is seeded, because the prices are now
--      official: Starter KES 600 to 250 subscribers, Growth KES 1,200 to
--      1,500, Scale KES 2,500 to 5,000. A published version is immutable, so
--      a future change is a new version rather than an edit.
--
--   2. A tenant that goes over its allowance gets one row here: the start of
--      a seven-day grace. The row is written once, so the clock cannot be
--      restarted by another request.

-- The catalogue forces row security on its owner, and its only policy is
-- a SELECT. The migration principal is the owner, so the seed needs the
-- force lifted for these three rows and put back immediately after.
ALTER TABLE platform_plan_versions NO FORCE ROW LEVEL SECURITY;

INSERT INTO platform_plan_versions
  (code, version, name, description, currency, base_price_minor,
   included_subscribers, billing_interval, entitlements, status)
VALUES
  (
    'starter', 1, 'Starter',
    'For an operator getting the billing and the network in one place.',
    'KES', 60000, 250, 'monthly',
    '{"billing.invoices":true,"network.radius":true,"hotspot.portal":true,"reports.export":true,"notifications.whatsapp":false,"support.priority":false}'::jsonb,
    'active'
  ),
  (
    'growth', 1, 'Growth',
    'For an operator whose book has outgrown one person''s memory.',
    'KES', 120000, 1500, 'monthly',
    '{"billing.invoices":true,"network.radius":true,"hotspot.portal":true,"reports.export":true,"notifications.whatsapp":true,"support.priority":true}'::jsonb,
    'active'
  ),
  (
    'scale', 1, 'Scale',
    'For a regional operator with several sites and a finance team.',
    'KES', 250000, 5000, 'monthly',
    '{"billing.invoices":true,"network.radius":true,"hotspot.portal":true,"reports.export":true,"notifications.whatsapp":true,"support.priority":true}'::jsonb,
    'active'
  )
ON CONFLICT (code, version) DO NOTHING;

ALTER TABLE platform_plan_versions FORCE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS platform_grace_periods (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  limit_key    text NOT NULL,
  limit_value  integer NOT NULL,
  used_value   integer NOT NULL,
  started_at   timestamptz(6) NOT NULL DEFAULT now(),
  ends_at      timestamptz(6) NOT NULL,
  notified_at  timestamptz(6),
  created_at   timestamptz(6) NOT NULL DEFAULT now(),
  updated_at   timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT platform_grace_periods_limit_nonempty
    CHECK (length(trim(limit_key)) > 0),
  CONSTRAINT platform_grace_periods_limit_positive
    CHECK (limit_value > 0),
  CONSTRAINT platform_grace_periods_ends_after_start
    CHECK (ends_at > started_at),
  CONSTRAINT platform_grace_periods_tenant_limit
    UNIQUE (tenant_id, limit_key)
);

CREATE INDEX IF NOT EXISTS platform_grace_periods_ends_idx
  ON platform_grace_periods (ends_at);

ALTER TABLE platform_grace_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_grace_periods FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_grace_periods_tenant_isolation
  ON platform_grace_periods;
CREATE POLICY platform_grace_periods_tenant_isolation
  ON platform_grace_periods
  FOR ALL TO app_user
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_grace_periods TO app_user;
