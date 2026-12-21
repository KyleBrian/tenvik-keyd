-- 0066_platform_payment_one_open_per_subscription
--
-- A single workspace subscription must not have multiple M-Pesa prompts
-- that could both collect the same monthly fee. Unknown outcomes remain open
-- until reconciliation, so a timeout cannot invite a duplicate charge.

CREATE UNIQUE INDEX IF NOT EXISTS platform_payments_one_open_per_subscription
  ON platform_payments (tenant_id, platform_subscription_id)
  WHERE status IN ('initiated', 'pending', 'unknown');
