-- Separate commercial sales paths from network access technology.
-- Legacy subscriber creation allowed PPPoE for every package. HotSpot
-- availability was represented by the portal flag, so preserve that
-- capability while keeping PPPoE available for every existing package.
ALTER TABLE public.plans
  ADD COLUMN IF NOT EXISTS prepaid_price_minor bigint,
  ADD COLUMN IF NOT EXISTS recurring_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS prepaid_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS supports_pppoe boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS supports_hotspot boolean NOT NULL DEFAULT false;

UPDATE public.plans AS plan
SET
  supports_hotspot =
    plan.is_hotspot
    OR EXISTS (
      SELECT 1
      FROM public.subscriptions AS subscription
      WHERE subscription.tenant_id = plan.tenant_id
        AND subscription.plan_id = plan.id
        AND subscription.access_type = 'hotspot'
    )
    OR EXISTS (
      SELECT 1
      FROM public.vouchers AS voucher
      WHERE voucher.tenant_id = plan.tenant_id
        AND voucher.plan_id = plan.id
        AND voucher.access_type = 'hotspot'
    ),
  supports_pppoe = true;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.plans'::regclass
      AND conname = 'plans_sales_channel_check'
  ) THEN
    ALTER TABLE public.plans
      ADD CONSTRAINT plans_sales_channel_check
      CHECK (recurring_enabled OR prepaid_enabled);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.plans'::regclass
      AND conname = 'plans_access_method_check'
  ) THEN
    ALTER TABLE public.plans
      ADD CONSTRAINT plans_access_method_check
      CHECK (supports_pppoe OR supports_hotspot);
  END IF;
END
$migration$;
