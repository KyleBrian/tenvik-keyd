-- Fair-use enforcement is independent of RADIUS provisioning.
-- radius_provisions describes the configured Access-Accept projection; it
-- must not be overwritten with transient CoA throttle state or FastTrack
-- degradation diagnostics.
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_tenant_id_id_key
  ON public.subscriptions (tenant_id, id);

CREATE TABLE IF NOT EXISTS public.fair_use_enforcement_states (
  tenant_id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  attributes jsonb NOT NULL DEFAULT '[]'::jsonb,
  applied_at timestamptz,
  state text NOT NULL DEFAULT 'pending',
  last_error text,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fair_use_enforcement_states_pkey
    PRIMARY KEY (tenant_id, subscription_id),
  CONSTRAINT fair_use_enforcement_states_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES public.tenants (id) ON DELETE CASCADE,
  CONSTRAINT fair_use_enforcement_states_subscription_tenant_fkey
    FOREIGN KEY (tenant_id, subscription_id)
    REFERENCES public.subscriptions (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS fair_use_enforcement_states_tenant_state_idx
  ON public.fair_use_enforcement_states (tenant_id, state);

ALTER TABLE public.fair_use_enforcement_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fair_use_enforcement_states FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON public.fair_use_enforcement_states
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.fair_use_enforcement_states TO app_user;
