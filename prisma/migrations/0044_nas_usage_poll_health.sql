-- Track usage collection separately from router reachability. A router may
-- answer identity/health probes while its session-counter endpoints fail.
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS usage_polled_at timestamptz,
  ADD COLUMN IF NOT EXISTS usage_poll_error text;
