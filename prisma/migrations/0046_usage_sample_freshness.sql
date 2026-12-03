-- A poll timestamp is not necessarily the time FreeRADIUS last updated
-- its cumulative counters. Keep freshness eligibility separate from the
-- sample timestamp so stale radacct rows cannot make fair-use enforcement
-- believe old counters are current.
ALTER TABLE usage_counter_samples
  ADD COLUMN IF NOT EXISTS is_freshness_sample boolean NOT NULL DEFAULT false;

-- RouterOS observations are taken directly from the active-session menu.
-- Preserve their historical freshness; existing RADIUS samples remain
-- ineligible because they were stamped at ingest time rather than at an
-- authoritative interim-update timestamp.
UPDATE usage_counter_samples
   SET is_freshness_sample = true
 WHERE source = 'routeros'
   AND is_baseline = false;
