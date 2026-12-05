ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS nas_device_id uuid;
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.subscriptions'::regclass AND conname='subscriptions_nas_device_tenant_fkey') THEN
  ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_nas_device_tenant_fkey FOREIGN KEY(tenant_id,nas_device_id) REFERENCES public.nas_devices(tenant_id,id) ON DELETE RESTRICT;
 END IF;
END $migration$;
CREATE INDEX IF NOT EXISTS subscriptions_tenant_nas_device_idx ON public.subscriptions(tenant_id,nas_device_id);
