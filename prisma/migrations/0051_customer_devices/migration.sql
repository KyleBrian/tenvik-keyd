-- The composite tenant-scoped FK below requires an explicit unique key.
-- The global primary key on id does not satisfy PostgreSQL's requirement for
-- a referenced (tenant_id, id) column pair.
CREATE UNIQUE INDEX IF NOT EXISTS vouchers_tenant_id_id_key
 ON public.vouchers(tenant_id,id);

CREATE TABLE IF NOT EXISTS public.customer_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, customer_id uuid NOT NULL, voucher_id uuid,
 mac_address text NOT NULL, name text, device_type text, first_seen_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT customer_devices_tenant_id_id_key UNIQUE(tenant_id,id),
 CONSTRAINT customer_devices_tenant_mac_key UNIQUE(tenant_id,mac_address),
 CONSTRAINT customer_devices_tenant_fkey FOREIGN KEY(tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
 CONSTRAINT customer_devices_customer_tenant_fkey FOREIGN KEY(tenant_id,customer_id) REFERENCES public.customers(tenant_id,id) ON DELETE CASCADE,
 CONSTRAINT customer_devices_voucher_tenant_fkey FOREIGN KEY(tenant_id,voucher_id) REFERENCES public.vouchers(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS customer_devices_tenant_customer_idx ON public.customer_devices(tenant_id,customer_id);
CREATE INDEX IF NOT EXISTS customer_devices_tenant_voucher_idx ON public.customer_devices(tenant_id,voucher_id);
ALTER TABLE public.customer_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_devices FORCE ROW LEVEL SECURITY;
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='customer_devices' AND policyname='tenant_isolation') THEN
  CREATE POLICY tenant_isolation ON public.customer_devices USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
 END IF;
END $migration$;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.customer_devices TO app_user;
