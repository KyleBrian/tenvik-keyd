-- 0039_platform_plan_subscriptions.sql
--
-- Tenvik's commercial plan catalogue and organisation subscription records.
-- This is distinct from ISP customer plans/subscriptions.
--
-- The catalogue is Tenvik-owned and has no tenant_id. Application users may
-- read active versions, plus retired versions already attached to their own
-- subscription. Plan authoring remains an operator/deployment responsibility
-- until a properly authorised platform administration model exists.
--
-- No plan rows are seeded: commercial prices and subscriber allowances have
-- not been approved yet.

CREATE TABLE IF NOT EXISTS platform_plan_versions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                  text NOT NULL,
  version               integer NOT NULL,
  name                  text NOT NULL,
  description           text,
  currency              char(3) NOT NULL DEFAULT 'KES',
  base_price_minor      bigint NOT NULL,
  included_subscribers  integer NOT NULL,
  billing_interval      text NOT NULL DEFAULT 'monthly',
  entitlements          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status                text NOT NULL DEFAULT 'draft',
  created_at            timestamptz(6) NOT NULL DEFAULT now(),
  updated_at            timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT platform_plan_versions_code_nonempty
    CHECK (length(trim(code)) > 0),
  CONSTRAINT platform_plan_versions_version_positive
    CHECK (version > 0),
  CONSTRAINT platform_plan_versions_name_nonempty
    CHECK (length(trim(name)) > 0),
  CONSTRAINT platform_plan_versions_currency_format
    CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT platform_plan_versions_price_nonnegative
    CHECK (base_price_minor >= 0),
  CONSTRAINT platform_plan_versions_allowance_positive
    CHECK (included_subscribers > 0),
  CONSTRAINT platform_plan_versions_monthly_only
    CHECK (billing_interval = 'monthly'),
  CONSTRAINT platform_plan_versions_status
    CHECK (status IN ('draft', 'active', 'retired')),
  CONSTRAINT platform_plan_versions_code_version
    UNIQUE (code, version)
);

CREATE INDEX IF NOT EXISTS platform_plan_versions_status_code_idx
  ON platform_plan_versions (status, code);

-- Prisma db push creates the base tables before numbered migrations on a
-- fresh database. In that case the CREATE TABLE IF NOT EXISTS statements
-- above intentionally do nothing, including skipping their inline CHECKs.
-- Add every CHECK separately, guarded by pg_constraint, so both fresh and
-- upgraded databases receive the same integrity rules. PostgreSQL does not
-- support ADD CONSTRAINT IF NOT EXISTS, hence the catalog checks.
DO $platform_plan_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_code_nonempty'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_code_nonempty
      CHECK (length(trim(code)) > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_version_positive'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_version_positive
      CHECK (version > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_name_nonempty'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_name_nonempty
      CHECK (length(trim(name)) > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_currency_format'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_currency_format
      CHECK (currency ~ '^[A-Z]{3}
CREATE TABLE IF NOT EXISTS platform_subscriptions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_version_id       uuid NOT NULL REFERENCES platform_plan_versions(id) ON DELETE RESTRICT,
  status                text NOT NULL DEFAULT 'pending',
  activated_at          timestamptz(6),
  current_period_start  timestamptz(6),
  current_period_end    timestamptz(6),
  cancel_at_period_end  boolean NOT NULL DEFAULT false,
  canceled_at           timestamptz(6),
  ended_at              timestamptz(6),
  created_at            timestamptz(6) NOT NULL DEFAULT now(),
  updated_at            timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT platform_subscriptions_status
    CHECK (status IN ('pending', 'active', 'past_due', 'grace', 'canceled', 'expired')),
  CONSTRAINT platform_subscriptions_period_window
    CHECK (
      (current_period_start IS NULL AND current_period_end IS NULL)
      OR
      (current_period_start IS NOT NULL
       AND current_period_end IS NOT NULL
       AND current_period_end > current_period_start)
    ),
  CONSTRAINT platform_subscriptions_activation_period
    CHECK (activated_at IS NULL OR current_period_start IS NOT NULL),
  CONSTRAINT platform_subscriptions_end_state
    CHECK (ended_at IS NULL OR status IN ('canceled', 'expired')),
  CONSTRAINT platform_subscriptions_cancel_timestamp
    CHECK (canceled_at IS NULL OR status = 'canceled')
);

-- As above, install the subscription CHECKs even when Prisma db push
-- created the table before this migration reached CREATE TABLE IF NOT EXISTS.
DO $platform_subscription_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_subscriptions'::regclass
      AND conname = 'platform_subscriptions_status'
  ) THEN
    ALTER TABLE platform_subscriptions
      ADD CONSTRAINT platform_subscriptions_status
      CHECK (status IN ('pending', 'active', 'past_due', 'grace', 'canceled', 'expired'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_subscriptions'::regclass
      AND conname = 'platform_subscriptions_period_window'
  ) THEN
    ALTER TABLE platform_subscriptions
      ADD CONSTRAINT platform_subscriptions_period_window
      CHECK (
        (current_period_start IS NULL AND current_period_end IS NULL)
        OR
        (current_period_start IS NOT NULL
         AND current_period_end IS NOT NULL
         AND current_period_end > current_period_start)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_subscriptions'::regclass
      AND conname = 'platform_subscriptions_activation_period'
  ) THEN
    ALTER TABLE platform_subscriptions
      ADD CONSTRAINT platform_subscriptions_activation_period
      CHECK (activated_at IS NULL OR current_period_start IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_subscriptions'::regclass
      AND conname = 'platform_subscriptions_end_state'
  ) THEN
    ALTER TABLE platform_subscriptions
      ADD CONSTRAINT platform_subscriptions_end_state
      CHECK (ended_at IS NULL OR status IN ('canceled', 'expired'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_subscriptions'::regclass
      AND conname = 'platform_subscriptions_cancel_timestamp'
  ) THEN
    ALTER TABLE platform_subscriptions
      ADD CONSTRAINT platform_subscriptions_cancel_timestamp
      CHECK (canceled_at IS NULL OR status = 'canceled');
  END IF;
END;
$platform_subscription_constraints$;

-- A tenant may retain historical canceled/expired subscriptions, but must
-- never have two pending or live platform subscriptions simultaneously.
CREATE UNIQUE INDEX IF NOT EXISTS platform_subscriptions_one_current_per_tenant
  ON platform_subscriptions (tenant_id)
  WHERE status IN ('pending', 'active', 'past_due', 'grace');

CREATE INDEX IF NOT EXISTS platform_subscriptions_tenant_status_idx
  ON platform_subscriptions (tenant_id, status);

CREATE INDEX IF NOT EXISTS platform_subscriptions_plan_version_idx
  ON platform_subscriptions (plan_version_id);

ALTER TABLE platform_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_subscriptions_tenant_isolation
  ON platform_subscriptions;
CREATE POLICY platform_subscriptions_tenant_isolation
  ON platform_subscriptions
  FOR ALL TO app_user
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_subscriptions TO app_user;

-- Active plan versions are globally discoverable. Retired versions remain
-- readable only by tenants that already hold a subscription to that version.
ALTER TABLE platform_plan_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_plan_versions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_plan_versions_active_read
  ON platform_plan_versions;
CREATE POLICY platform_plan_versions_active_read
  ON platform_plan_versions
  FOR SELECT TO app_user
  USING (
    status = 'active'
    OR EXISTS (
      SELECT 1
      FROM platform_subscriptions ps
      WHERE ps.plan_version_id = platform_plan_versions.id
        AND ps.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  );

REVOKE INSERT, UPDATE, DELETE ON platform_plan_versions FROM app_user;
GRANT SELECT ON platform_plan_versions TO app_user;

-- A published version is immutable. Commercial changes require a new version;
-- retiring a version does not rewrite the terms existing customers accepted.
CREATE OR REPLACE FUNCTION protect_platform_plan_version_terms()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.status <> 'draft' AND (
    NEW.code IS DISTINCT FROM OLD.code
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.name IS DISTINCT FROM OLD.name
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.base_price_minor IS DISTINCT FROM OLD.base_price_minor
    OR NEW.included_subscribers IS DISTINCT FROM OLD.included_subscribers
    OR NEW.billing_interval IS DISTINCT FROM OLD.billing_interval
    OR NEW.entitlements IS DISTINCT FROM OLD.entitlements
  ) THEN
    RAISE EXCEPTION 'Published platform plan versions are immutable; create a new version';
  END IF;

  IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'A retired platform plan version cannot be reactivated';
  END IF;

  IF OLD.status = 'active' AND NEW.status NOT IN ('active', 'retired') THEN
    RAISE EXCEPTION 'An active platform plan version can only remain active or be retired';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS platform_plan_versions_immutable_terms
  ON platform_plan_versions;
CREATE TRIGGER platform_plan_versions_immutable_terms
  BEFORE UPDATE ON platform_plan_versions
  FOR EACH ROW
  EXECUTE FUNCTION protect_platform_plan_version_terms();

-- New subscriptions can only attach to a currently published plan version.
-- Existing subscriptions retain access to their retired version.
CREATE OR REPLACE FUNCTION require_active_platform_plan_version()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  selected_status text;
BEGIN
  SELECT status INTO selected_status
  FROM platform_plan_versions
  WHERE id = NEW.plan_version_id;

  IF selected_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'A platform subscription requires an active plan version';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS platform_subscriptions_require_active_plan
  ON platform_subscriptions;
CREATE TRIGGER platform_subscriptions_require_active_plan
  BEFORE INSERT OR UPDATE OF plan_version_id ON platform_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION require_active_platform_plan_version();
);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_price_nonnegative'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_price_nonnegative
      CHECK (base_price_minor >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_allowance_positive'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_allowance_positive
      CHECK (included_subscribers > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_monthly_only'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_monthly_only
      CHECK (billing_interval = 'monthly');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'platform_plan_versions'::regclass
      AND conname = 'platform_plan_versions_status'
  ) THEN
    ALTER TABLE platform_plan_versions
      ADD CONSTRAINT platform_plan_versions_status
      CHECK (status IN ('draft', 'active', 'retired'));
  END IF;
END;
$platform_plan_constraints$;


CREATE TABLE IF NOT EXISTS platform_subscriptions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_version_id       uuid NOT NULL REFERENCES platform_plan_versions(id) ON DELETE RESTRICT,
  status                text NOT NULL DEFAULT 'pending',
  activated_at          timestamptz(6),
  current_period_start  timestamptz(6),
  current_period_end    timestamptz(6),
  cancel_at_period_end  boolean NOT NULL DEFAULT false,
  canceled_at           timestamptz(6),
  ended_at              timestamptz(6),
  created_at            timestamptz(6) NOT NULL DEFAULT now(),
  updated_at            timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT platform_subscriptions_status
    CHECK (status IN ('pending', 'active', 'past_due', 'grace', 'canceled', 'expired')),
  CONSTRAINT platform_subscriptions_period_window
    CHECK (
      (current_period_start IS NULL AND current_period_end IS NULL)
      OR
      (current_period_start IS NOT NULL
       AND current_period_end IS NOT NULL
       AND current_period_end > current_period_start)
    ),
  CONSTRAINT platform_subscriptions_activation_period
    CHECK (activated_at IS NULL OR current_period_start IS NOT NULL),
  CONSTRAINT platform_subscriptions_end_state
    CHECK (ended_at IS NULL OR status IN ('canceled', 'expired')),
  CONSTRAINT platform_subscriptions_cancel_timestamp
    CHECK (canceled_at IS NULL OR status = 'canceled')
);

-- A tenant may retain historical canceled/expired subscriptions, but must
-- never have two pending or live platform subscriptions simultaneously.
CREATE UNIQUE INDEX IF NOT EXISTS platform_subscriptions_one_current_per_tenant
  ON platform_subscriptions (tenant_id)
  WHERE status IN ('pending', 'active', 'past_due', 'grace');

CREATE INDEX IF NOT EXISTS platform_subscriptions_tenant_status_idx
  ON platform_subscriptions (tenant_id, status);

CREATE INDEX IF NOT EXISTS platform_subscriptions_plan_version_idx
  ON platform_subscriptions (plan_version_id);

ALTER TABLE platform_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_subscriptions_tenant_isolation
  ON platform_subscriptions;
CREATE POLICY platform_subscriptions_tenant_isolation
  ON platform_subscriptions
  FOR ALL TO app_user
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_subscriptions TO app_user;

-- Active plan versions are globally discoverable. Retired versions remain
-- readable only by tenants that already hold a subscription to that version.
ALTER TABLE platform_plan_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_plan_versions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_plan_versions_active_read
  ON platform_plan_versions;
CREATE POLICY platform_plan_versions_active_read
  ON platform_plan_versions
  FOR SELECT TO app_user
  USING (
    status = 'active'
    OR EXISTS (
      SELECT 1
      FROM platform_subscriptions ps
      WHERE ps.plan_version_id = platform_plan_versions.id
        AND ps.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  );

REVOKE INSERT, UPDATE, DELETE ON platform_plan_versions FROM app_user;
GRANT SELECT ON platform_plan_versions TO app_user;

-- A published version is immutable. Commercial changes require a new version;
-- retiring a version does not rewrite the terms existing customers accepted.
CREATE OR REPLACE FUNCTION protect_platform_plan_version_terms()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.status <> 'draft' AND (
    NEW.code IS DISTINCT FROM OLD.code
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.name IS DISTINCT FROM OLD.name
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.base_price_minor IS DISTINCT FROM OLD.base_price_minor
    OR NEW.included_subscribers IS DISTINCT FROM OLD.included_subscribers
    OR NEW.billing_interval IS DISTINCT FROM OLD.billing_interval
    OR NEW.entitlements IS DISTINCT FROM OLD.entitlements
  ) THEN
    RAISE EXCEPTION 'Published platform plan versions are immutable; create a new version';
  END IF;

  IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'A retired platform plan version cannot be reactivated';
  END IF;

  IF OLD.status = 'active' AND NEW.status NOT IN ('active', 'retired') THEN
    RAISE EXCEPTION 'An active platform plan version can only remain active or be retired';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS platform_plan_versions_immutable_terms
  ON platform_plan_versions;
CREATE TRIGGER platform_plan_versions_immutable_terms
  BEFORE UPDATE ON platform_plan_versions
  FOR EACH ROW
  EXECUTE FUNCTION protect_platform_plan_version_terms();

-- New subscriptions can only attach to a currently published plan version.
-- Existing subscriptions retain access to their retired version.
CREATE OR REPLACE FUNCTION require_active_platform_plan_version()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  selected_status text;
BEGIN
  SELECT status INTO selected_status
  FROM platform_plan_versions
  WHERE id = NEW.plan_version_id;

  IF selected_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'A platform subscription requires an active plan version';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS platform_subscriptions_require_active_plan
  ON platform_subscriptions;
CREATE TRIGGER platform_subscriptions_require_active_plan
  BEFORE INSERT OR UPDATE OF plan_version_id ON platform_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION require_active_platform_plan_version();
