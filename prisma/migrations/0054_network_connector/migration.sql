-- 0054_network_connector
--
-- A management connector is a separate capability from a discovery collector.
-- The connector can only claim typed, server-authorized RouterOS operations.
-- Its token lookup is scoped by app.token_hash and remains FORCE RLS.
--
-- All DDL is additive and safe to retry.

CREATE TABLE IF NOT EXISTS public.network_connectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL,
  token_prefix text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  token_expires_at timestamptz(6) NOT NULL,
  last_seen_at timestamptz(6),
  version text,
  last_error text,
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT network_connectors_status_check
    CHECK (status IN ('pending', 'online', 'offline', 'revoked')),
  CONSTRAINT network_connectors_tenant_id_name_key UNIQUE (tenant_id, name),
  CONSTRAINT network_connectors_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT network_connectors_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS network_connectors_tenant_status_idx
  ON public.network_connectors (tenant_id, status);
CREATE INDEX IF NOT EXISTS network_connectors_tenant_last_seen_idx
  ON public.network_connectors (tenant_id, last_seen_at);

CREATE TABLE IF NOT EXISTS public.router_connector_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  nas_device_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT router_connector_bindings_tenant_id_nas_device_id_fkey
    FOREIGN KEY (tenant_id, nas_device_id)
    REFERENCES public.nas_devices (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT router_connector_bindings_tenant_id_connector_id_fkey
    FOREIGN KEY (tenant_id, connector_id)
    REFERENCES public.network_connectors (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT router_connector_bindings_tenant_id_nas_device_id_key
    UNIQUE (tenant_id, nas_device_id)
);

CREATE INDEX IF NOT EXISTS router_connector_bindings_tenant_id_connector_id_idx
  ON public.router_connector_bindings (tenant_id, connector_id);

CREATE TABLE IF NOT EXISTS public.network_connector_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  nas_device_id uuid NOT NULL,
  operation text NOT NULL,
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  idempotency_key text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  available_at timestamptz(6) NOT NULL DEFAULT now(),
  expires_at timestamptz(6) NOT NULL,
  lease_id uuid,
  lease_token_hash text,
  lease_expires_at timestamptz(6),
  fencing_generation bigint NOT NULL DEFAULT 0,
  result jsonb,
  error_code text,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  started_at timestamptz(6),
  completed_at timestamptz(6),
  CONSTRAINT network_connector_operations_status_check
    CHECK (status IN ('pending', 'leased', 'succeeded', 'failed', 'cancelled')),
  CONSTRAINT network_connector_operations_attempts_check
    CHECK (attempts >= 0 AND max_attempts > 0),
  CONSTRAINT network_connector_operations_fencing_check
    CHECK (fencing_generation >= 0),
  CONSTRAINT network_connector_operations_idempotency_key_check
    CHECK (length(idempotency_key) > 0),
  CONSTRAINT network_connector_operations_tenant_id_idempotency_key_key
    UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT network_connector_operations_tenant_id_connector_id_fkey
    FOREIGN KEY (tenant_id, connector_id)
    REFERENCES public.network_connectors (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT network_connector_operations_tenant_id_nas_device_id_fkey
    FOREIGN KEY (tenant_id, nas_device_id)
    REFERENCES public.nas_devices (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS network_connector_operations_connector_id_status_available_at_idx
  ON public.network_connector_operations (connector_id, status, available_at);
CREATE INDEX IF NOT EXISTS network_connector_operations_status_lease_expires_at_idx
  ON public.network_connector_operations (status, lease_expires_at);
CREATE INDEX IF NOT EXISTS network_connector_operations_tenant_id_nas_device_id_created_at_idx
  ON public.network_connector_operations (tenant_id, nas_device_id, created_at);

-- Connector identity lookup is allowed only for the presented token hash.
-- Tenant operators can manage their own connector records after auth.
ALTER TABLE public.network_connectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.network_connectors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS network_connectors_select ON public.network_connectors;
CREATE POLICY network_connectors_select ON public.network_connectors
  FOR SELECT TO app_user
  USING (
    token_hash = nullif(current_setting('app.token_hash', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );
DROP POLICY IF EXISTS network_connectors_insert ON public.network_connectors;
CREATE POLICY network_connectors_insert ON public.network_connectors
  FOR INSERT TO app_user
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );
DROP POLICY IF EXISTS network_connectors_update ON public.network_connectors;
CREATE POLICY network_connectors_update ON public.network_connectors
  FOR UPDATE TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS network_connectors_delete ON public.network_connectors;
CREATE POLICY network_connectors_delete ON public.network_connectors
  FOR DELETE TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE public.router_connector_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.router_connector_bindings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS router_connector_bindings_tenant_isolation ON public.router_connector_bindings;
CREATE POLICY router_connector_bindings_tenant_isolation ON public.router_connector_bindings
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE public.network_connector_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.network_connector_operations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS network_connector_operations_tenant_isolation ON public.network_connector_operations;
CREATE POLICY network_connector_operations_tenant_isolation ON public.network_connector_operations
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.network_connectors TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.router_connector_bindings TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.network_connector_operations TO app_user;
