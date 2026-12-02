-- 0037_platform_trials.sql
--
-- The organisation's trial of Tenvik itself. This is separate from
-- subscriptions.is_trial, which is an ISP's trial of internet service for
-- one of its customers.
--
-- Each organisation receives one 14-day trial when it is created. The
-- application records the window; expiry is not yet an access suspension
-- policy. That policy must be agreed separately before enforcement is added.

CREATE TABLE IF NOT EXISTS platform_trials (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  started_at   timestamptz NOT NULL DEFAULT now(),
  ends_at      timestamptz NOT NULL,
  converted_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_trials_valid_window CHECK (ends_at > started_at),
  CONSTRAINT platform_trials_conversion_after_start
    CHECK (converted_at IS NULL OR converted_at >= started_at)
);

CREATE INDEX IF NOT EXISTS platform_trials_ends_at_idx
  ON platform_trials (ends_at);

ALTER TABLE platform_trials ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_trials FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_trials_tenant_isolation ON platform_trials;
CREATE POLICY platform_trials_tenant_isolation ON platform_trials
  FOR ALL TO app_user
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_trials TO app_user;
