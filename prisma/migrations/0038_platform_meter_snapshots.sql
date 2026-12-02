-- 0038_platform_meter_snapshots.sql
--
-- Historical measurements for Tenvik's own commercial metering.
-- These are not ISP usage rollups and do not create invoices, enforce
-- subscriber limits, or change ISP service state.
--
-- One row per tenant, metric and UTC calendar day. Reprocessing the daily
-- job updates that day's observation rather than double-counting it.

CREATE TABLE IF NOT EXISTS platform_meter_snapshots (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  metric_key    text NOT NULL,
  snapshot_date date NOT NULL,
  value         bigint NOT NULL,
  measured_at   timestamptz(6) NOT NULL DEFAULT now(),
  created_at    timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT platform_meter_snapshots_metric_key_nonempty
    CHECK (length(trim(metric_key)) > 0),
  CONSTRAINT platform_meter_snapshots_value_nonnegative
    CHECK (value >= 0),
  CONSTRAINT platform_meter_snapshots_tenant_metric_day
    UNIQUE (tenant_id, metric_key, snapshot_date)
);

CREATE INDEX IF NOT EXISTS platform_meter_snapshots_tenant_date_idx
  ON platform_meter_snapshots (tenant_id, snapshot_date);

ALTER TABLE platform_meter_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_meter_snapshots FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_meter_snapshots_tenant_isolation
  ON platform_meter_snapshots;
CREATE POLICY platform_meter_snapshots_tenant_isolation
  ON platform_meter_snapshots
  FOR ALL TO app_user
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_meter_snapshots TO app_user;
