CREATE TABLE IF NOT EXISTS public.voucher_batches (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 plan_id uuid NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT, name text NOT NULL,
 quantity integer NOT NULL CHECK (quantity > 0), price_minor bigint NOT NULL CHECK (price_minor >= 0),
 currency text NOT NULL DEFAULT 'KES', access_type text NOT NULL DEFAULT 'hotspot' CHECK (access_type IN ('hotspot','pppoe')),
 redeem_by_expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT voucher_batches_tenant_id_id_key UNIQUE (tenant_id,id)
);
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS batch_id uuid;
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.vouchers'::regclass AND conname='vouchers_batch_tenant_fkey') THEN
  ALTER TABLE public.vouchers ADD CONSTRAINT vouchers_batch_tenant_fkey FOREIGN KEY (tenant_id,batch_id) REFERENCES public.voucher_batches(tenant_id,id) ON DELETE RESTRICT;
 END IF;
END $migration$;
CREATE INDEX IF NOT EXISTS voucher_batches_tenant_created_idx ON public.voucher_batches(tenant_id,created_at);
CREATE INDEX IF NOT EXISTS vouchers_tenant_batch_idx ON public.vouchers(tenant_id,batch_id);
ALTER TABLE public.voucher_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voucher_batches FORCE ROW LEVEL SECURITY;
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='voucher_batches' AND policyname='tenant_isolation') THEN
  CREATE POLICY tenant_isolation ON public.voucher_batches USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
 END IF;
END $migration$;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.voucher_batches TO app_user;
