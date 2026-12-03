-- Persist the selected router for subscriptions so worker provisioning,
-- suspension and recovery stay pinned to the same NAS.
ALTER TABLE public.subscriptions
  ADD COLUMN nas_device_id uuid;

ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_nas_device_tenant_fkey
  FOREIGN KEY (tenant_id, nas_device_id)
  REFERENCES public.nas_devices (tenant_id, id)
  ON DELETE RESTRICT;

CREATE INDEX subscriptions_tenant_nas_device_idx
  ON public.subscriptions (tenant_id, nas_device_id);
