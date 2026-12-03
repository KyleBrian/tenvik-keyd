-- Persistent voucher series. Existing vouchers remain unbatched until a
-- new generation request creates a batch; no existing code or expiry changes.
CREATE TABLE public.voucher_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  currency text NOT NULL DEFAULT 'KES',
  access_type text NOT NULL DEFAULT 'hotspot'
    CHECK (access_type IN ('hotspot', 'pppoe')),
  redeem_by_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT voucher_batches_tenant_id_id_key UNIQUE (tenant_id, id)
);

ALTER TABLE public.vouchers
  ADD COLUMN batch_id uuid;

ALTER TABLE public.vouchers
  ADD CONSTRAINT vouchers_batch_tenant_fkey
  FOREIGN KEY (tenant_id, batch_id)
  REFERENCES public.voucher_batches (tenant_id, id)
  ON DELETE RESTRICT;

CREATE INDEX voucher_batches_tenant_created_idx
  ON public.voucher_batches (tenant_id, created_at DESC);

CREATE INDEX vouchers_tenant_batch_idx
  ON public.vouchers (tenant_id, batch_id);

ALTER TABLE public.voucher_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voucher_batches FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON public.voucher_batches
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.voucher_batches TO app_user;
