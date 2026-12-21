-- 0063_platform_entitlement_document
--
-- Normalize the existing published plan capability maps to the versioned
-- entitlement document consumed by lib/platform/entitlements.ts.
--
-- This is a representation migration only: no plan price, allowance,
-- feature value, plan code or published plan version changes.
--
-- The published-plan guard permits this one lossless envelope conversion:
-- the old flat feature map must become the exact schema-v1 features object,
-- with no limits added. All commercial and feature terms remain immutable.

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
    OR (
      NEW.entitlements IS DISTINCT FROM OLD.entitlements
      AND NOT (
        jsonb_typeof(OLD.entitlements) = 'object'
        AND NEW.entitlements = jsonb_build_object(
          'schemaVersion', 1,
          'features', OLD.entitlements,
          'limits', '{}'::jsonb
        )
      )
    )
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

UPDATE platform_plan_versions
SET entitlements = jsonb_build_object(
  'schemaVersion', 1,
  'features', entitlements,
  'limits', '{}'::jsonb
),
updated_at = now()
WHERE jsonb_typeof(entitlements) = 'object'
  AND NOT (entitlements ? 'schemaVersion')
  AND (
    entitlements ? 'billing.invoices'
    OR entitlements ? 'network.radius'
    OR entitlements ? 'hotspot.portal'
  );
