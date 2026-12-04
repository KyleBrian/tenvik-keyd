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

-- Replace the original single-column plan foreign keys so the
-- Prisma relation and the database both express the same composite scope.
DO $voucher_plan_fk_cleanup$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT conname
      FROM pg_constraint
     WHERE contype = 'f'
       AND confrelid = 'public.plans'::regclass
       AND conrelid IN (
         'public.vouchers'::regclass,
         'public.voucher_batches'::regclass
       )
       AND cardinality(conkey) = 1
  LOOP
    IF (SELECT conrelid = 'public.vouchers'::regclass
          FROM pg_constraint WHERE conname = constraint_name) THEN
      EXECUTE format('ALTER TABLE public.vouchers DROP CONSTRAINT %I', constraint_name);
    ELSE
      EXECUTE format('ALTER TABLE public.voucher_batches DROP CONSTRAINT %I', constraint_name);
    END IF;
  END LOOP;
END
$voucher_plan_fk_cleanup$;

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
