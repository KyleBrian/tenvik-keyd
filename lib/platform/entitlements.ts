/**
 * Tenvik platform-plan entitlement evaluation.
 *
 * This module interprets the JSON capabilities attached to a versioned
 * PlatformPlanVersion. It is deliberately pure: it does not decide whether
 * an organisation's trial or subscription is active, create invoices, or
 * suspend/limit ISP service.
 *
 * Contract (schemaVersion 1):
 * {
 *   schemaVersion: 1,
 *   features: { "reports.export": true },
 *   limits: { "staff.users": 5 }
 * }
 *
 * The empty object is accepted as the existing database default and grants
 * nothing. Every other malformed or unknown schema fails closed.
 */

export interface PlatformEntitlementDocument {
  schemaVersion: 1;
  features: Readonly<Record<string, boolean>>;
  limits: Readonly<Record<string, number>>;
}

export type PlatformEntitlementParseResult =
  | { ok: true; value: PlatformEntitlementDocument }
  | {
      ok: false;
      reason:
        | "invalid_document"
        | "unsupported_schema_version"
        | "invalid_document_keys"
        | "invalid_features"
        | "invalid_limits";
    };

export type PlatformLimitResult =
  | { ok: true; limit: number | null }
  | {
      ok: false;
      reason:
        | "invalid_limit_key"
        | "invalid_document"
        | "unsupported_schema_version"
        | "invalid_document_keys"
        | "invalid_features"
        | "invalid_limits";
    };

const ENTITLEMENT_KEY = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

function isEntitlementKey(value: string): boolean {
  return ENTITLEMENT_KEY.test(value);
}

/**
 * Validate and normalize the plan's JSONB entitlement document.
 *
 * No coercion is performed: strings such as "true" or "5" are invalid.
 * This prevents a malformed plan row from accidentally granting access.
 */
export function parsePlatformEntitlements(
  input: unknown,
): PlatformEntitlementParseResult {
  if (!isRecord(input)) {
    return { ok: false, reason: "invalid_document" };
  }

  // Existing plans default to {}. Treat it as an intentionally empty
  // capability set, not as a grant of every feature.
  if (Object.keys(input).length === 0) {
    return {
      ok: true,
      value: {
        schemaVersion: 1,
        features: {},
        limits: {},
      },
    };
  }

  if (input.schemaVersion !== 1) {
    return { ok: false, reason: "unsupported_schema_version" };
  }

  const keys = Object.keys(input);
  if (
    keys.some(
      (key) =>
        key !== "schemaVersion" && key !== "features" && key !== "limits",
    )
  ) {
    return { ok: false, reason: "invalid_document_keys" };
  }

  if (!isRecord(input.features)) {
    return { ok: false, reason: "invalid_features" };
  }

  if (!isRecord(input.limits)) {
    return { ok: false, reason: "invalid_limits" };
  }

  const features: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(input.features)) {
    if (!isEntitlementKey(key) || typeof value !== "boolean") {
      return { ok: false, reason: "invalid_features" };
    }
    features[key] = value;
  }

  const limits: Record<string, number> = {};
  for (const [key, value] of Object.entries(input.limits)) {
    if (
      !isEntitlementKey(key) ||
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < 0
    ) {
      return { ok: false, reason: "invalid_limits" };
    }
    limits[key] = value;
  }

  return {
    ok: true,
    value: {
      schemaVersion: 1,
      features,
      limits,
    },
  };
}

/**
 * Return true only when a valid plan document explicitly enables the key.
 * Missing keys, malformed documents and invalid keys all fail closed.
 */
export function isPlatformFeatureEnabled(
  entitlements: unknown,
  featureKey: string,
): boolean {
  if (!isEntitlementKey(featureKey)) return false;

  const parsed = parsePlatformEntitlements(entitlements);
  return parsed.ok && parsed.value.features[featureKey] === true;
}

/**
 * Resolve an optional numeric plan limit.
 *
 * A null limit means the plan does not define that limit; it does NOT mean
 * unlimited usage. Callers must apply their own documented default.
 */
export function getPlatformLimit(
  entitlements: unknown,
  limitKey: string,
): PlatformLimitResult {
  if (!isEntitlementKey(limitKey)) {
    return { ok: false, reason: "invalid_limit_key" };
  }

  const parsed = parsePlatformEntitlements(entitlements);
  if (!parsed.ok) return parsed;

  return {
    ok: true,
    limit: Object.prototype.hasOwnProperty.call(parsed.value.limits, limitKey)
      ? parsed.value.limits[limitKey]
      : null,
  };
}

export interface SubscriberAllowanceEvaluation {
  included: number;
  used: number;
  remaining: number;
  overBy: number;
  withinAllowance: boolean;
}

/**
 * Compare the current billable-subscriber meter with the plan's allowance.
 *
 * This is an observation for upgrade guidance only. It does not block
 * provisioning, throttle traffic, suspend an organisation or charge overages.
 */
export function evaluateSubscriberAllowance(
  includedSubscribers: number,
  billableSubscribers: number,
):
  | { ok: true; value: SubscriberAllowanceEvaluation }
  | { ok: false; reason: "invalid_included_allowance" | "invalid_billable_count" } {
  if (!Number.isSafeInteger(includedSubscribers) || includedSubscribers <= 0) {
    return { ok: false, reason: "invalid_included_allowance" };
  }

  if (!Number.isSafeInteger(billableSubscribers) || billableSubscribers < 0) {
    return { ok: false, reason: "invalid_billable_count" };
  }

  const overBy = Math.max(0, billableSubscribers - includedSubscribers);

  return {
    ok: true,
    value: {
      included: includedSubscribers,
      used: billableSubscribers,
      remaining: Math.max(0, includedSubscribers - billableSubscribers),
      overBy,
      withinAllowance: overBy === 0,
    },
  };
}
