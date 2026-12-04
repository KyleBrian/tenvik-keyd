-- A worker crash must not strand a claimed job in "running" forever.
-- The lease token fences off an older worker after a later tick reclaims it.
ALTER TABLE public.job_queue
  ADD COLUMN IF NOT EXISTS lock_token uuid;

-- The claim query scans expired running leases separately from pending work.
CREATE INDEX IF NOT EXISTS job_queue_running_lease_idx
  ON public.job_queue (locked_until)
  WHERE status = 'running';
