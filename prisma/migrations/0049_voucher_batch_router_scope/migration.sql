CREATE UNIQUE INDEX IF NOT EXISTS nas_devices_tenant_id_id_key ON public.nas_devices(tenant_id,id);
ALTER TABLE public.voucher_batches ADD COLUMN IF NOT EXISTS nas_device_id uuid;
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.voucher_batches'::regclass AND conname='voucher_batches_nas_device_tenant_fkey') THEN
  ALTER TABLE public.voucher_batches ADD CONSTRAINT voucher_batches_nas_device_tenant_fkey FOREIGN KEY(tenant_id,nas_device_id) REFERENCES public.nas_devices(tenant_id,id) ON DELETE RESTRICT;
 END IF;
END $migration$;
CREATE INDEX IF NOT EXISTS voucher_batches_tenant_nas_idx ON public.voucher_batches(tenant_id,nas_device_id);
