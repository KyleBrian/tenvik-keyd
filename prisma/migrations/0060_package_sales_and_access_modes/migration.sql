-- Separate commercial sales paths from network access technology.
-- Legacy behaviour was inferred from is_hotspot, so backfill the explicit
-- access capabilities to preserve existing package behaviour.
ALTER TABLE public.plans
  ADD COLUMN IF NOT EXISTS recurring_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS prepaid_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS supports_pppoe boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS supports_hotspot boolean NOT NULL DEFAULT false;

UPDATE public.plans
SET
  supports_hotspot = is_hotspot,
  supports_pppoe = NOT is_hotspot;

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
