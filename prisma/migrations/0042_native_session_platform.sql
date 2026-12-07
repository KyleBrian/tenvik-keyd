-- Persist the platform proven by the one-time native authentication handoff.
-- Existing browser sessions remain web sessions; ordinary web sign-in cannot
-- select or spoof a native platform.
--
-- The migration runner bootstraps an empty database from the current Prisma
-- schema before replaying SQL migrations. Session.platform can therefore
-- already exist here. Reconcile that schema-created column rather than
-- failing on a duplicate ADD COLUMN.
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'web';

-- Keep the constraint safe to replay as well. Check the owning table so a
-- same-named constraint elsewhere cannot suppress creation on sessions.
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'sessions_platform_check'
       AND conrelid = 'public.sessions'::regclass
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_platform_check
      CHECK (platform IN ('web', 'desktop', 'android'));
  END IF;
END
$migration$;
