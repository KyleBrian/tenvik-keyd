-- ---------------------------------------------------------------------------
-- 0034_usage_counter_samples.sql
--
-- Preserve timestamped cumulative counter observations for RouterOS and
-- FreeRADIUS. Rollups must be derived from differences between observations,
-- not from the latest cumulative value being assigned wholly to the session's
-- start period.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS usage_counter_samples (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source             text NOT NULL,
  source_key         text NOT NULL,
  username           text NOT NULL,
  nas_address        text,
  session_key        text NOT NULL,
  session_started_at timestamptz NOT NULL,
  sampled_at         timestamptz NOT NULL,
  input_octets       bigint NOT NULL DEFAULT 0,
  output_octets      bigint NOT NULL DEFAULT 0,
  session_seconds    bigint NOT NULL DEFAULT 0,
  session_ended_at   timestamptz,
  is_baseline        boolean NOT NULL DEFAULT false,
  is_incomplete      boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS usage_counter_samples_identity_sample_key
  ON usage_counter_samples (tenant_id, source, source_key, sampled_at);

CREATE INDEX IF NOT EXISTS usage_counter_samples_tenant_user_sampled_idx
  ON usage_counter_samples (tenant_id, username, sampled_at);

CREATE INDEX IF NOT EXISTS usage_counter_samples_tenant_source_sampled_idx
  ON usage_counter_samples (tenant_id, source_key, sampled_at);

ALTER TABLE usage_counter_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_counter_samples FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'usage_counter_samples'
       AND policyname = 'tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON usage_counter_samples
      USING (
        tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
      )
      WITH CHECK (
        tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
      );
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON usage_counter_samples TO app_user;
  ELSE
    RAISE NOTICE 'role app_user does not exist; skipping grants on usage_counter_samples';
  END IF;
END
$$;

-- Existing rollups remain measured according to the legacy attribution rule.
-- New sample-derived rollups explicitly carry their allocation quality.
ALTER TABLE usage_rollups
  ADD COLUMN IF NOT EXISTS estimated boolean NOT NULL DEFAULT false;
