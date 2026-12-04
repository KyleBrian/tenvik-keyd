-- Enforce tenant ownership of plans referenced by voucher stock.
--
-- A globally unique plan UUID proves that a plan exists; it does not prove
-- that the plan belongs to the same tenant as the voucher or batch. The
-- API checks this before writes, but the database must preserve the invariant
-- for every writer as well.
CREATE UNIQUE INDEX plans_tenant_id_id_key
  ON public.plans (tenant_id, id);

DO $voucher_plan_scope_preflight$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.vouchers v
      JOIN public.plans p ON p.id = v.plan_id
     WHERE v.tenant_id <> p.tenant_id
  ) THEN
    RAISE EXCEPTION
      'Cannot add tenant-scoped voucher plan constraints: existing vouchers reference another tenant''s plan';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.voucher_batches b
      JOIN public.plans p ON p.id = b.plan_id
     WHERE b.tenant_id <> p.tenant_id
  ) THEN
    RAISE EXCEPTION
      'Cannot add tenant-scoped voucher plan constraints: existing voucher batches reference another tenant''s plan';
  END IF;
END
$voucher_plan_scope_preflight$;

ALTER TABLE public.vouchers
  ADD CONSTRAINT vouchers_plan_tenant_fkey
  FOREIGN KEY (tenant_id, plan_id)
  REFERENCES public.plans (tenant_id, id)
  ON DELETE RESTRICT;

ALTER TABLE public.voucher_batches
  ADD CONSTRAINT voucher_batches_plan_tenant_fkey
  FOREIGN KEY (tenant_id, plan_id)
  REFERENCES public.plans (tenant_id, id)
  ON DELETE RESTRICT;
