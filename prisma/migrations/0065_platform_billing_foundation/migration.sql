-- 0065_platform_billing_foundation
--
-- Dedicated Tenvik subscription payments. These must never share the ISP
-- subscriber payment tables or ledger. Callback token hashes allow a callback
-- to identify the pending checkout before the provider checkout id is linked.
--
-- CREATE TABLE IF NOT EXISTS is intentional: fresh CI databases run
-- prisma db push before numbered migrations. The schema may already have
-- created these tables; the migration still installs the SQL-only constraints,
-- RLS policies and grants in either path.

ALTER TABLE platform_subscriptions
  DROP CONSTRAINT IF EXISTS platform_subscriptions_status;

ALTER TABLE platform_subscriptions
  ADD CONSTRAINT platform_subscriptions_status
  CHECK (status IN ('pending', 'trialing', 'active', 'past_due', 'grace', 'canceled', 'expired'));

-- Trialing is a current subscription state and must participate in the same
-- one-current-subscription invariant as pending and paid states.
DROP INDEX IF EXISTS platform_subscriptions_one_current_per_tenant;
CREATE UNIQUE INDEX platform_subscriptions_one_current_per_tenant
  ON platform_subscriptions (tenant_id)
  WHERE status IN ('pending', 'trialing', 'active', 'past_due', 'grace');

CREATE TABLE IF NOT EXISTS platform_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  platform_subscription_id uuid NOT NULL,
  plan_version_id uuid NOT NULL REFERENCES platform_plan_versions(id) ON DELETE RESTRICT,
  provider text NOT NULL DEFAULT 'mpesa',
  amount_minor bigint NOT NULL,
  currency char(3) NOT NULL DEFAULT 'KES',
  phone text NOT NULL,
  status text NOT NULL DEFAULT 'initiated',
  idempotency_key text NOT NULL,
  checkout_request_id text UNIQUE,
  merchant_request_id text,
  callback_token_hash text NOT NULL UNIQUE,
  mpesa_receipt_number text UNIQUE,
  failure_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  settled_at timestamptz(6),
  failed_at timestamptz(6)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payments'::regclass AND conname = 'platform_payments_subscription_tenant_fk') THEN
    ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_subscription_tenant_fk
      FOREIGN KEY (tenant_id, platform_subscription_id)
      REFERENCES platform_subscriptions (tenant_id, id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payments'::regclass AND conname = 'platform_payments_plan_version_positive') THEN
    ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_plan_version_positive CHECK (amount_minor > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payments'::regclass AND conname = 'platform_payments_currency_format') THEN
    ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_currency_format CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payments'::regclass AND conname = 'platform_payments_status') THEN
    ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_status CHECK (status IN ('initiated', 'pending', 'unknown', 'succeeded', 'failed', 'cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payments'::regclass AND conname = 'platform_payments_provider') THEN
    ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_provider CHECK (provider = 'mpesa');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payments'::regclass AND conname = 'platform_payments_idempotency_key_nonempty') THEN
    ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_idempotency_key_nonempty CHECK (length(trim(idempotency_key)) > 0);
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS platform_payments_tenant_idempotency
  ON platform_payments (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS platform_payments_tenant_status_created
  ON platform_payments (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS platform_payments_subscription_created
  ON platform_payments (platform_subscription_id, created_at);

CREATE TABLE IF NOT EXISTS platform_payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  platform_payment_id uuid NOT NULL,
  provider text NOT NULL,
  event_type text NOT NULL,
  external_id text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz(6) NOT NULL DEFAULT now(),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payment_events'::regclass AND conname = 'platform_payment_events_payment_tenant_fk') THEN
    ALTER TABLE platform_payment_events ADD CONSTRAINT platform_payment_events_payment_tenant_fk
      FOREIGN KEY (tenant_id, platform_payment_id)
      REFERENCES platform_payments (tenant_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'platform_payment_events'::regclass AND conname = 'platform_payment_events_provider_external_unique') THEN
    ALTER TABLE platform_payment_events ADD CONSTRAINT platform_payment_events_provider_external_unique
      UNIQUE (provider, external_id);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS platform_payment_events_tenant_created
  ON platform_payment_events (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS platform_payment_events_payment
  ON platform_payment_events (platform_payment_id);

ALTER TABLE platform_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_payments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_payments_tenant_isolation ON platform_payments;
CREATE POLICY platform_payments_tenant_isolation
  ON platform_payments
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_payments TO app_user;

ALTER TABLE platform_payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_payment_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_payment_events_tenant_isolation ON platform_payment_events;
CREATE POLICY platform_payment_events_tenant_isolation
  ON platform_payment_events
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_payment_events TO app_user;
