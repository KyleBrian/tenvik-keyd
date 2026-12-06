-- 0055_usage_rollup_completeness
--
-- Preserve the difference between an estimated allocation and an incomplete
-- terminal session observation. A RouterOS session can disappear between
-- polls; the last observed counters are known, but the bytes after that poll
-- and before the session ended are not. Fair-use must not enforce from that
-- partial period as if it were complete.
--
-- Additive and safe to retry. Existing rollups remain complete unless the
-- new sample reconciliation marks a period otherwise.

ALTER TABLE public.usage_rollups
  ADD COLUMN IF NOT EXISTS incomplete boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.usage_rollups.incomplete IS
  'True when a contributing session ended without a final counter observation in this billing period.';
