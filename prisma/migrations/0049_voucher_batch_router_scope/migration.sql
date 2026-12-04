-- Keep voucher batches tied to the router selected at generation time.
-- The composite foreign key prevents a tenant from attaching a batch to
-- another tenant's NAS device.
CREATE UNIQUE INDEX nas_devices_tenant_id_id_key
  ON public.nas_devices (tenant_id, id);

ALTER TABLE public.voucher_batches
  ADD COLUMN nas_device_id uuid;

ALTER TABLE public.voucher_batches
  ADD CONSTRAINT voucher_batches_nas_device_tenant_fkey
  FOREIGN KEY (tenant_id, nas_device_id)
  REFERENCES public.nas_devices (tenant_id, id)
  ON DELETE RESTRICT;

CREATE INDEX voucher_batches_tenant_nas_idx
  ON public.voucher_batches (tenant_id, nas_device_id);
