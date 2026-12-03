-- Package-level fair-use policy. Existing capped packages retain the
-- previous behaviour (enabled, both access types, throttle action).
ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS fair_use_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS fair_use_access text NOT NULL DEFAULT 'both',
  ADD COLUMN IF NOT EXISTS fair_use_action text NOT NULL DEFAULT 'throttle',
  ADD COLUMN IF NOT EXISTS fair_use_throttle_kbps integer;

DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_fair_use_access_check') THEN
    ALTER TABLE plans ADD CONSTRAINT plans_fair_use_access_check
      CHECK (fair_use_access IN ('both', 'hotspot', 'pppoe', 'none'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_fair_use_action_check') THEN
    ALTER TABLE plans ADD CONSTRAINT plans_fair_use_action_check
      CHECK (fair_use_action IN ('throttle', 'monitor_only'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_fair_use_throttle_positive_check') THEN
    ALTER TABLE plans ADD CONSTRAINT plans_fair_use_throttle_positive_check
      CHECK (fair_use_throttle_kbps IS NULL OR fair_use_throttle_kbps > 0);
  END IF;
END
$migration$;
