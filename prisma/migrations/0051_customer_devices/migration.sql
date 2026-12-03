-- Persist customer-owned MAC devices and their current voucher assignment.
-- The composite keys make cross-tenant customer/voucher references impossible.
ALTER TABLE public.vouchers
  ADD CONSTRAINT vouchers_tenant_id_id_key UNIQUE (tenant_id, id);

CREATE TABLE public.customer_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  voucher_id uuid,
  mac_address text NOT NULL,
  name text,
  device_type text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_devices_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT customer_devices_tenant_mac_key UNIQUE (tenant_id, mac_address),
  CONSTRAINT customer_devices_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES public.tenants (id) ON DELETE CASCADE,
  CONSTRAINT customer_devices_customer_tenant_fkey
    FOREIGN KEY (tenant_id, customer_id)
    REFERENCES public.customers (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT customer_devices_voucher_tenant_fkey
    FOREIGN KEY (tenant_id, voucher_id)
    REFERENCES public.vouchers (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX customer_devices_tenant_customer_idx
  ON public.customer_devices (tenant_id, customer_id);
CREATE INDEX customer_devices_tenant_voucher_idx
  ON public.customer_devices (tenant_id, voucher_id);

ALTER TABLE public.customer_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_devices FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON public.customer_devices
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_devices TO app_user;
