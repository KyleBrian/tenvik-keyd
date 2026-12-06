-- Persist the platform proven by the one-time native authentication handoff.
-- Existing browser sessions remain web sessions; ordinary web sign-in cannot
-- select or spoof a native platform.
ALTER TABLE sessions
  ADD COLUMN platform text NOT NULL DEFAULT 'web';

ALTER TABLE sessions
  ADD CONSTRAINT sessions_platform_check
  CHECK (platform IN ('web', 'desktop', 'android'));
