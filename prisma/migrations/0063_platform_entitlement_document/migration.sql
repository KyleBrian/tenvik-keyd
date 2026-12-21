-- 0063_platform_entitlement_document
--
-- Normalize the existing published plan capability maps to the versioned
-- entitlement document consumed by lib/platform/entitlements.ts.
--
-- This is a representation migration only: no plan price, allowance,
-- feature value, plan code or published plan version changes.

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
