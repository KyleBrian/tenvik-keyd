-- ---------------------------------------------------------------------------
-- Network session log.
--
-- One row per subscriber session, with the MAC and IP the subscriber used,
-- and whether the session was PPPoE or hotspot.
--
-- This is the table that answers the questions an operator actually asks:
-- "who is using this IP", "which MAC was on this account last night", and
-- "how much did hotspot traffic move this month versus PPPoE".
--
-- Tenant-scoped, like everything else that belongs to an operator.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS network_session_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscriber_id uuid REFERENCES subscriptions(id) ON DELETE SET NULL,
  nas_device_id uuid REFERENCES nas_devices(id) ON DELETE SET NULL,

  access_type   text NOT NULL DEFAULT 'unknown',
  mac_address   text,
  ip_address    text,
  session_key   text,
  username      text,

  bytes_in      bigint NOT NULL DEFAULT 0,
  bytes_out     bigint NOT NULL DEFAULT 0,
  seconds       bigint NOT NULL DEFAULT 0,

  started_at    timestamptz NOT NULL,
  ended_at      timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS network_session_logs_tenant_started_idx ON network_session_logs (tenant_id, started_at);
CREATE INDEX IF NOT EXISTS network_session_logs_tenant_type_idx ON network_session_logs (tenant_id, access_type, started_at);
CREATE INDEX IF NOT EXISTS network_session_logs_tenant_mac_idx ON network_session_logs (tenant_id, mac_address);
CREATE INDEX IF NOT EXISTS network_session_logs_session_key_idx ON network_session_logs (session_key);

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS access_type text NOT NULL DEFAULT 'pppoe';
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS mac_address text;

DO $$
DECLARE
  t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    EXECUTE 'ALTER TABLE network_session_logs ENABLE ROW LEVEL SECURITY';

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'network_session_logs'
        AND policyname = 'tenant_isolation'
    ) THEN
      EXECUTE
        'CREATE POLICY tenant_isolation ON network_session_logs
         USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
         WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)';
    END IF;

    GRANT SELECT, INSERT, UPDATE, DELETE ON network_session_logs TO app_user;
  ELSE
    RAISE NOTICE 'role app_user does not exist; skipping grants on network_session_logs';
  END IF;
END $$;
