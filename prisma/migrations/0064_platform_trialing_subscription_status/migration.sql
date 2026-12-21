-- 0064_platform_trialing_subscription_status
--
-- Workspace creation and the existing-workspace backfill both persist
-- PlatformSubscription.status = 'trialing'. The original 0039 constraint
-- predates the 14-day Tenvik platform trial and omitted that valid state.
-- Keep the database contract aligned with the application lifecycle.

ALTER TABLE platform_subscriptions
  DROP CONSTRAINT IF EXISTS platform_subscriptions_status;

ALTER TABLE platform_subscriptions
  ADD CONSTRAINT platform_subscriptions_status
  CHECK (
    status IN (
      'pending',
      'trialing',
      'active',
      'past_due',
      'grace',
      'canceled',
      'expired'
    )
  );
