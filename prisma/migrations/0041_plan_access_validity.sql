-- 0041_plan_access_validity.sql
-- Keep prepaid hotspot access duration separate from RouterOS session timeout.
-- One day preserves the previous fixed 24-hour hotspot packet for existing plans.
ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS validity_days integer NOT NULL DEFAULT 1;

ALTER TABLE plans
  ADD CONSTRAINT plans_validity_days_check
  CHECK (validity_days BETWEEN 1 AND 3650);
