/**
 * Fair-use policy.
 *
 * WHAT "USED" MEANS
 *
 * Used is BYTES, not time and not a session count. A subscriber's
 * consumption for the period is the total of the input and output octets
 * recorded for them, measured over the SUBSCRIPTION'S CURRENT BILLING
 * PERIOD — the same window the subscription is billed for, so a customer
 * who upgrades mid-month is not charged against a window that has nothing
 * to do with their plan.
 *
 * The measurement comes from `usage_rollups`, one row per (subscription,
 * period). "Used in the current period" is the sum of the rollups whose
 * period start falls inside [currentPeriodStart, currentPeriodEnd). Only
 * whole rollups are counted: a rollup is a billing period, and a period
 * that straddles the boundary of another period is not split, because
 * FreeRADIUS accounting cannot be split either — a session is one row with
 * one start and one stop.
 *
 * HOW THE CAP IS READ
 *
 * The cap is the plan's `data_cap_bytes`, read through the subscription's
 * plan. A cap of zero means UNLIMITED, not "already exceeded": zero is
 * also what a plan gets when the operator has not thought about fair use
 * yet, and treating that as an exceeded cap would throttle every
 * subscriber on the platform.
 *
 * WHEN THE CAP IS EXCEEDED
 *
 * Only when used > cap. At the cap exactly nothing happens: a customer who
 * has used precisely their allowance has not exceeded it. The comparison
 * is strict.
 *
 * WHAT HAPPENS WHEN IT IS EXCEEDED
 *
 * The session is THROTTLED, not killed and not rejected. Rejecting at
 * authorisation does nothing to a session that is already connected — the
 * customer keeps their full speed until they happen to reconnect, which
 * for a nightly-billed ISP can be days. So the decision produces a CoA
 * (Change of Authorisation, RFC 5176) attribute set that is pushed to the
 * live session: the session stays up, the speed drops.
 *
 * The attribute set therefore carries the session identifier as well as
 * the rate. A CoA packet without `Acct-Session-Id` cannot address a
 * session, and a NAS that cannot match the session silently drops the
 * packet — which looks exactly like "the router ignored my CoA".
 */

import {
  projectPlanToAttributes,
  type RadiusAttribute,
  type RadiusVendor,
} from "@/lib/radius/provisioner";

/** The plan fields the policy needs. */
export interface FupPlan {
  /** The plan's data allowance in bytes. Zero means unlimited. */
  dataCapBytes: bigint;
  downloadKbps: number;
  uploadKbps: number;
  /** The NAS dialect, so the throttle attributes match the router. */
  radiusVendor?: RadiusVendor | string | null;
  fairUseEnabled?: boolean;
  fairUseAccess?: string;
  fairUseAction?: string;
  fairUseThrottleKbps?: number | null;
}

export interface TenantFairUsePolicy {
  configured?: boolean;
  enabled: boolean;
  access: string;
  action: string;
  throttleKbps: number | null;
}

export interface EffectiveFairUsePolicy {
  enabled: boolean;
  access: string;
  action: string;
  throttleKbps: number | null;
}

/**
 * Resolve the policy without silently changing legacy packages.
 * Until an ISP explicitly saves its shared policy, existing per-package
 * enforcement settings remain authoritative. Once configured, the tenant
 * policy overrides every package's enforcement behaviour; package caps
 * remain untouched.
 */
export function resolveFairUsePolicy(
  plan: {
    fairUseEnabled?: boolean;
    fairUseAccess?: string;
    fairUseAction?: string;
    fairUseThrottleKbps?: number | null;
  },
  tenantPolicy: TenantFairUsePolicy,
): EffectiveFairUsePolicy {
  if (tenantPolicy.configured !== true) {
    return {
      enabled: plan.fairUseEnabled !== false,
      access: plan.fairUseAccess ?? "both",
      action: plan.fairUseAction ?? "throttle",
      throttleKbps: plan.fairUseThrottleKbps ?? null,
    };
  }

  return {
    enabled: tenantPolicy.enabled,
    access: tenantPolicy.access,
    action: tenantPolicy.action,
    throttleKbps: tenantPolicy.throttleKbps,
  };
}

/** A rollup as far as the policy is concerned. */
export interface FupUsage {
  inputOctets: bigint;
  outputOctets: bigint;
  periodStart: Date;
}

/** What the policy decided. */
export interface FupDecision {
  /** True only when used > cap and the cap is not unlimited. */
  exceeded: boolean;
  /** "none" while the subscriber is within their allowance. */
  action: "none" | "throttle" | "monitor_only";
  usedBytes: bigint;
  capBytes: bigint;
  /** How far over the cap the subscriber is. Zero when not exceeded. */
  overBytes: bigint;
  /** The reduced speed, in kilobits per second. */
  throttleKbps: number;
  throttleDownloadKbps?: number;
  throttleUploadKbps?: number;
  /** The rate attributes for the throttle. Empty when not exceeded. */
  attributes: RadiusAttribute[];
  /** A human-readable explanation, for the job log and the dashboard. */
  reason: string;
}

/** A throttle that is ready to be pushed to a live session. */
export interface CoaThrottle {
  username: string;
  /** The session id as the NAS knows it. */
  sessionId: string;
  /**
   * The full CoA attribute set: the session identifier plus the rate.
   * Ready to be encoded into a CoA-Request.
   */
  attributes: RadiusAttribute[];
  /** The reduced speed, in kilobits per second. */
  throttleKbps: number;
  throttleDownloadKbps?: number;
  throttleUploadKbps?: number;
  /** Why the throttle was applied. */
  reason: string;
}

/**
 * The fraction of the plan speed a throttled subscriber keeps.
 *
 * A quarter of the paid speed: slow enough to be a real consequence, fast
 * enough that email and browsing still work. A customer who is over their
 * allowance is paying for the network, not being disconnected from it.
 */
export const DEFAULT_FUP_THROTTLE_RATIO = 0.25;

/**
 * The floor for the throttled speed.
 *
 * A 64 kbps line is enough for a text session. Anything slower reads as
 * "the internet is broken" rather than "you have used your allowance".
 */
export const MIN_FUP_THROTTLE_KBPS = 64;

/**
 * Whether the most recent accounting observation and its source poll are
 * trustworthy enough for a new live-session enforcement decision.
 */
export function isUsageMeasurementFresh(input: {
  hasLiveSession: boolean;
  latestSampleAt: Date | null;
  now: Date;
  maxAgeMs: number;
  routerPollsHealthy?: boolean;
}): boolean {
  if (!input.hasLiveSession) return true;
  if (!input.latestSampleAt) return false;
  if (input.now.getTime() - input.latestSampleAt.getTime() > input.maxAgeMs) {
    return false;
  }
  return input.routerPollsHealthy !== false;
}

/**
 * Whether a live subscriber can safely receive a new usage-based decision.
 *
 * A failed or stale poll is not evidence of zero usage. Keep the last
 * verified network state for live sessions until a fresh counter sample is
 * reconciled. With no live session, the worker may still clean up an orphaned
 * Tenvik-managed queue, but it cannot throttle a disconnected subscriber.
 */
export function shouldPauseFairUseEnforcement(input: {
  hasLiveSession: boolean;
  measured: boolean;
  measurementFresh: boolean;
  /** False when a contributing session ended without a final counter snapshot. */
  measurementComplete?: boolean;
}): boolean {
  return input.hasLiveSession && (
    !input.measurementFresh ||
    !input.measured ||
    input.measurementComplete === false
  );
}

/**
 * The cap of a plan, normalised.
 *
 * Zero (and anything negative, which would be a data-entry accident) means
 * unlimited.
 */
export function capBytesForPlan(plan: {
  dataCapBytes: bigint | null | undefined;
}): bigint {
  const cap = plan.dataCapBytes ?? 0n;
  return cap > 0n ? cap : 0n;
}

/**
 * The bytes used inside a billing period.
 *
 * The rollups whose period start falls within the period are summed. The
 * period is half-open: [periodStart, periodEnd).
 */
export function usedBytesForPeriod(
  rollups: readonly FupUsage[],
  periodStart: Date,
  periodEnd: Date,
): bigint {
  const from = periodStart.getTime();
  const to = periodEnd.getTime();

  let used = 0n;
  for (const rollup of rollups) {
    const at = rollup.periodStart.getTime();
    if (at < from || at >= to) continue;
    used += rollup.inputOctets + rollup.outputOctets;
  }
  return used;
}

/**
 * Has the cap been exceeded?
 *
 * Strictly greater than. At the cap exactly, nothing has been exceeded.
 * A cap of zero is unlimited and is never exceeded.
 */
export function capExceeded(usedBytes: bigint, capBytes: bigint): boolean {
  if (capBytes <= 0n) return false;
  return usedBytes > capBytes;
}

/**
 * The speed a throttled subscriber is left with.
 *
 * An explicit override wins — it is how an operator sets a house policy
 * without a code change. Otherwise the throttle is a fraction of the plan's
 * speed, with a floor so the connection stays usable.
 */
export interface FupThrottleRates {
  downloadKbps: number;
  uploadKbps: number;
}

/**
 * Calculate each direction independently and cap it at the purchased plan
 * rate. A configured override is a requested ceiling, never permission to
 * increase a subscriber's contracted speed.
 */
export function throttleRatesFor(
  plan: { downloadKbps: number; uploadKbps: number; fairUseThrottleKbps?: number | null },
  overrideKbps?: number | null,
): FupThrottleRates {
  const packageRate = plan.fairUseThrottleKbps;
  const override =
    typeof packageRate === "number" && Number.isFinite(packageRate) && packageRate > 0
      ? Math.floor(packageRate)
      : typeof overrideKbps === "number" && Number.isFinite(overrideKbps) && overrideKbps > 0
        ? Math.floor(overrideKbps)
        : null;

  const boundedRate = (planRate: number): number => {
    if (!Number.isFinite(planRate) || planRate <= 0) return 0;
    const purchased = Math.floor(planRate);
    const requested = override ?? Math.max(
      MIN_FUP_THROTTLE_KBPS,
      Math.floor(purchased * DEFAULT_FUP_THROTTLE_RATIO),
    );
    return Math.min(purchased, Math.max(1, requested));
  };

  return {
    downloadKbps: boundedRate(plan.downloadKbps),
    uploadKbps: boundedRate(plan.uploadKbps),
  };
}

/** Backwards-compatible download-rate projection for existing summaries. */
export function throttleKbpsFor(
  plan: { downloadKbps: number; uploadKbps?: number; fairUseThrottleKbps?: number | null },
  overrideKbps?: number | null,
): number {
  return throttleRatesFor({
    downloadKbps: plan.downloadKbps,
    uploadKbps: plan.uploadKbps ?? plan.downloadKbps,
    fairUseThrottleKbps: plan.fairUseThrottleKbps,
  }, overrideKbps).downloadKbps;
}

/**
 * The vendor dialect of a plan, normalised.
 *
 * The projection helper already knows the three dialects the platform
 * supports; anything else is treated as MikroTik, which is the default and
 * by far the most common.
 */
export function vendorOf(plan: {
  radiusVendor?: RadiusVendor | string | null;
}): RadiusVendor {
  const raw = (plan.radiusVendor ?? "mikrotik").toString().toLowerCase();
  if (raw === "wispr") return "wISPr";
  if (raw === "cisco") return "cisco";
  return "mikrotik";
}

/**
 * The rate attributes for a throttled session.
 *
 * The projection helper is reused rather than reimplemented, so the
 * throttle is encoded exactly like a plan's rate — including the MikroTik
 * rx/tx order, which is the classic "my speeds are backwards" bug.
 */
export function throttleAttributes(
  downloadKbps: number,
  uploadKbps: number,
  vendor: RadiusVendor,
): RadiusAttribute[] {
  return projectPlanToAttributes({ downloadKbps, uploadKbps }, vendor);
}

/**
 * Apply the policy.
 *
 * The decision is pure: it reads the counters and the cap and says what
 * should happen. It does not know whether a session is live, and it does
 * not talk to a router.
 */
export function evaluateFup(input: {
  usedBytes: bigint;
  capBytes: bigint;
  throttleKbps: number;
  throttleDownloadKbps?: number;
  throttleUploadKbps?: number;
  vendor?: RadiusVendor;
  accessType?: string;
  fairUseEnabled?: boolean;
  fairUseAccess?: string;
  fairUseAction?: string;
}): FupDecision {
  const { usedBytes, capBytes } = input;
  const vendor = input.vendor ?? "mikrotik";
  const throttleDownloadKbps = Math.max(0, Math.floor(input.throttleDownloadKbps ?? input.throttleKbps));
  const throttleUploadKbps = Math.max(0, Math.floor(input.throttleUploadKbps ?? input.throttleKbps));
  const throttleKbps = throttleDownloadKbps;

  if (capBytes <= 0n) {
    return {
      exceeded: false,
      action: "none",
      usedBytes,
      capBytes: 0n,
      overBytes: 0n,
      throttleKbps,
      attributes: [],
      reason: "No data cap configured — unlimited.",
    };
  }

  if (!capExceeded(usedBytes, capBytes)) {
    return {
      exceeded: false,
      action: "none",
      usedBytes,
      capBytes,
      overBytes: 0n,
      throttleKbps,
      attributes: [],
      reason:
        usedBytes === capBytes
          ? "Exactly at the cap — not exceeded."
          : "Within the allowance.",
    };
  }

  const overBytes = usedBytes - capBytes;
  const accessPolicy = input.fairUseAccess ?? "both";
  const accessApplies =
    accessPolicy === "both" ||
    (accessPolicy !== "none" && accessPolicy === (input.accessType ?? "pppoe"));

  if (input.fairUseEnabled === false || !accessApplies) {
    return {
      exceeded: true,
      action: "none",
      usedBytes,
      capBytes,
      overBytes,
      throttleKbps,
      attributes: [],
      reason: input.fairUseEnabled === false
        ? `Over the cap by ${overBytes} bytes — fair-use enforcement is disabled for this package.`
        : `Over the cap by ${overBytes} bytes — this package does not apply fair use to ${input.accessType ?? "this access type"}.`,
    };
  }

  if (throttleDownloadKbps <= 0 || throttleUploadKbps <= 0) {
    return {
      exceeded: true,
      action: "none",
      usedBytes,
      capBytes,
      overBytes,
      throttleKbps,
      throttleDownloadKbps,
      throttleUploadKbps,
      attributes: [],
      reason: "Over the cap, but the package does not have valid positive upload and download rates; no throttle was sent.",
    };
  }

  if (input.fairUseAction === "monitor_only") {
    return {
      exceeded: true,
      action: "monitor_only",
      usedBytes,
      capBytes,
      overBytes,
      throttleKbps,
      attributes: [],
      reason: `Over the cap by ${overBytes} bytes — monitor-only policy; service speed is unchanged.`,
    };
  }

  return {
    exceeded: true,
    action: "throttle",
    usedBytes,
    capBytes,
    overBytes,
    throttleKbps,
    throttleDownloadKbps,
    throttleUploadKbps,
    attributes: throttleAttributes(throttleDownloadKbps, throttleUploadKbps, vendor),
    reason: `Over the cap by ${overBytes} bytes — throttling to ${throttleDownloadKbps} kbps down / ${throttleUploadKbps} kbps up.`,
  };
}

/**
 * The session id as it goes into a CoA packet.
 *
 * `normalizeSessionId` in the radius module strips everything that is not a
 * hex digit, which is right for the MikroTik session ids it was written
 * for but corrupts a UUID-shaped session id. A CoA is addressed by an exact
 * match, so the id is only stripped of the `0x` prefix RouterOS adds and
 * lower-cased — never truncated.
 */
export function coaSessionId(
  sessionId: string,
  vendor: RadiusVendor = "mikrotik",
): string {
  const trimmed = sessionId.trim();
  // RouterOS prepends 0x and emits hex session ids in mixed case. Preserve
  // other NAS vendors' identifiers exactly; their session IDs are opaque.
  return vendor === "mikrotik"
    ? trimmed.replace(/^0x/i, "").toLowerCase()
    : trimmed;
}

/**
 * Select sessions that need a CoA after the last successful application.
 *
 * The stored attributes are subscription-level, while RADIUS can have more
 * than one live session for a username. A session that started after the
 * last successful CoA has not necessarily received that change.
 */
export function sessionsNeedingCoa<T extends { startTime: Date }>(
  sessions: readonly T[],
  input: { alreadyApplied: boolean; appliedAt: Date | null },
): T[] {
  if (!input.alreadyApplied || !input.appliedAt) return [...sessions];
  const appliedAt = input.appliedAt.getTime();
  return sessions.filter((session) => session.startTime.getTime() >= appliedAt);
}

/**
 * Build a CoA that restores the plan's mutable attributes.
 *
 * MikroTik's Total-Limit attributes are Access-Accept limits, not mutable
 * CoA attributes. They remain in the RADIUS reply for the next login; a
 * change to the hard quota requires re-authentication rather than sending
 * unsupported attributes in a CoA packet.
 */
export function coaRestoreFromPlan(params: {
  username: string;
  sessionId: string;
  vendor: RadiusVendor;
  planAttributes: RadiusAttribute[];
}): CoaThrottle | null {
  const sessionId = coaSessionId(params.sessionId, params.vendor);
  if (!sessionId) return null;

  const mutableAttributes =
    params.vendor === "mikrotik"
      ? params.planAttributes.filter((item) =>
          ["Mikrotik-Group", "Mikrotik-Rate-Limit", "Port-Limit"].includes(
            item.attribute,
          ),
        )
      : params.planAttributes;

  if (mutableAttributes.length === 0) return null;

  return {
    username: params.username,
    sessionId,
    attributes: [
      { attribute: "Acct-Session-Id", value: sessionId },
      ...mutableAttributes,
    ],
    throttleKbps: 0,
    reason: "Fair-use allowance reset; restoring the subscription plan rate.",
  };
}

/**
 * Build the CoA attribute set for a throttle.
 *
 * Returns null when there is nothing to do, so the caller does not have to
 * re-check the policy. The returned attributes are ready to be encoded into
 * a CoA-Request: the session identifier, so the packet can be addressed,
 * and the rate, so the downgrade is applied to a session that is already
 * connected.
 */
export function buildCoaThrottle(params: {
  username: string;
  sessionId: string;
  usedBytes: bigint;
  capBytes: bigint;
  throttleKbps: number;
  vendor?: RadiusVendor;
  accessType?: string;
  fairUseEnabled?: boolean;
  fairUseAccess?: string;
  fairUseAction?: string;
}): CoaThrottle | null {
  const decision = evaluateFup({
    usedBytes: params.usedBytes,
    capBytes: params.capBytes,
    throttleKbps: params.throttleKbps,
    vendor: params.vendor,
    accessType: params.accessType,
    fairUseEnabled: params.fairUseEnabled,
    fairUseAccess: params.fairUseAccess,
    fairUseAction: params.fairUseAction,
  });

  if (decision.action !== "throttle") return null;

  const sessionId = coaSessionId(params.sessionId, params.vendor ?? "mikrotik");
  if (!sessionId) return null;

  return {
    username: params.username,
    sessionId,
    attributes: [
      { attribute: "Acct-Session-Id", value: sessionId },
      ...decision.attributes,
    ],
    throttleKbps: decision.throttleKbps,
    reason: decision.reason,
  };
}

/**
 * The same attribute set, for a decision that has already been made.
 *
 * Used by the enforcement handler, which evaluates the policy once per
 * subscription and then needs the CoA form of the same decision.
 */
export function coaThrottleFromDecision(params: {
  username: string;
  sessionId: string;
  decision: FupDecision;
  vendor?: RadiusVendor;
}): CoaThrottle | null {
  if (params.decision.action !== "throttle") return null;

  const sessionId = coaSessionId(params.sessionId, params.vendor ?? "mikrotik");
  if (!sessionId) return null;

  return {
    username: params.username,
    sessionId,
    attributes: [
      { attribute: "Acct-Session-Id", value: sessionId },
      ...params.decision.attributes,
    ],
    throttleKbps: params.decision.throttleKbps,
    throttleDownloadKbps: params.decision.throttleDownloadKbps,
    throttleUploadKbps: params.decision.throttleUploadKbps,
    reason: params.decision.reason,
  };
}
