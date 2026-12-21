-- 0063_platform_entitlement_document
--
-- Normalize the existing published plan capability maps to the versioned
-- entitlement document consumed by lib/platform/entitlements.ts.
--
-- This is a representation migration only: no plan price, allowance,
-- feature value, plan code or published plan version changes.
--
-- Published plan versions are immutable. This one-time, lossless data
-- representation conversion runs while the immutable-terms trigger is
-- temporarily removed, then reinstates the original trigger unchanged.
-- Application roles still have no write grant on platform_plan_versions.

DROP TRIGGER IF EXISTS platform_plan_versions_immutable_terms
  ON platform_plan_versions;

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

CREATE TRIGGER platform_plan_versions_immutable_terms
  BEFORE UPDATE ON platform_plan_versions
  FOR EACH ROW
  EXECUTE FUNCTION protect_platform_plan_version_terms();
