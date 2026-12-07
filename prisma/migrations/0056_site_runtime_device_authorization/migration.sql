-- Short-lived, single-use authorization codes for the integrated Windows site runtime.
-- The code is scoped to one tenant, site and explicit router allowlist.
CREATE TABLE IF NOT EXISTS public.site_runtime_device_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  name text NOT NULL,
  router_ids jsonb NOT NULL,
  user_code_hash text NOT NULL UNIQUE,
  expires_at timestamptz(6) NOT NULL,
  consumed_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT site_runtime_device_authorizations_router_ids_array
    CHECK (jsonb_typeof(router_ids) = 'array'),
  CONSTRAINT site_runtime_device_authorizations_code_hash_length
    CHECK (length(user_code_hash) = 64)
);

CREATE INDEX IF NOT EXISTS site_runtime_device_authorizations_tenant_expiry_idx
  ON public.site_runtime_device_authorizations (tenant_id, expires_at);

ALTER TABLE public.site_runtime_device_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_runtime_device_authorizations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_runtime_device_authorizations_select ON public.site_runtime_device_authorizations;
CREATE POLICY site_runtime_device_authorizations_select
  ON public.site_runtime_device_authorizations FOR SELECT TO app_user
  USING (
    user_code_hash = nullif(current_setting('app.token_hash', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );
DROP POLICY IF EXISTS site_runtime_device_authorizations_insert ON public.site_runtime_device_authorizations;
CREATE POLICY site_runtime_device_authorizations_insert
  ON public.site_runtime_device_authorizations FOR INSERT TO app_user
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS site_runtime_device_authorizations_update ON public.site_runtime_device_authorizations;
CREATE POLICY site_runtime_device_authorizations_update
  ON public.site_runtime_device_authorizations FOR UPDATE TO app_user
  USING (
    user_code_hash = nullif(current_setting('app.token_hash', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    user_code_hash = nullif(current_setting('app.token_hash', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE ON public.site_runtime_device_authorizations TO app_user;

-- Keep an encrypted, short-lived exchange receipt so the desktop can safely
-- retry if the HTTP response is lost after the server commits enrollment.
ALTER TABLE public.site_runtime_device_authorizations
  ADD COLUMN IF NOT EXISTS management_token_ciphertext text,
  ADD COLUMN IF NOT EXISTS discovery_token_ciphertext text,
  ADD COLUMN IF NOT EXISTS recovery_expires_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz(6);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'site_runtime_device_authorizations_credential_pair_check'
      AND conrelid = 'public.site_runtime_device_authorizations'::regclass
  ) THEN
    ALTER TABLE public.site_runtime_device_authorizations
      ADD CONSTRAINT site_runtime_device_authorizations_credential_pair_check
      CHECK (
        (management_token_ciphertext IS NULL AND discovery_token_ciphertext IS NULL)
        OR
        (management_token_ciphertext IS NOT NULL AND discovery_token_ciphertext IS NOT NULL)
      );
  END IF;
END $$;
