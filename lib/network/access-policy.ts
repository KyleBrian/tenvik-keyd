export type AuthenticationAuthority = "automatic" | "freeradius" | "router_local";
export type AccessType = "pppoe" | "hotspot";

export interface AccessPolicyNas {
  id: string;
  siteId: string | null;
  vendor: string;
  isActive: boolean;
}

/**
 * Resolve the accounting source using the same authority rules as provisioning.
 * Explicit central authority remains a RADIUS requirement even when its
 * database is unavailable; callers must fail closed rather than fall back.
 */
export function accountingSourceForSubscription(input: {
  requestedAuthority: AuthenticationAuthority;
  accessType: AccessType;
  onlineTimeLimitSeconds: number;
  radiusAvailable: boolean;
  assignedNasDeviceId: string | null;
  /** Last successfully provisioned source; it outranks today's configuration. */
  resolvedAccountingSource?: "radius" | "routeros" | null;
}): "radius" | "routeros" {
  if (input.resolvedAccountingSource) return input.resolvedAccountingSource;
  if (input.requestedAuthority === "freeradius") return "radius";
  if (input.requestedAuthority === "router_local") return "routeros";
  if (input.accessType === "hotspot" &&
      (input.onlineTimeLimitSeconds > 0 || Boolean(input.assignedNasDeviceId))) {
    return "routeros";
  }
  return input.radiusAvailable ? "radius" : "routeros";
}

export interface AccessPolicyInput {
  requestedAuthority: AuthenticationAuthority;
  accessType: AccessType;
  onlineTimeLimitSeconds: number;
  radiusAvailable: boolean;
  assignedNasDeviceId: string | null;
  siteId: string | null;
  nasDevices: readonly AccessPolicyNas[];
}

export type AccessPolicyResolution =
  | {
      ok: true;
      authority: Exclude<AuthenticationAuthority, "automatic">;
      accountingSource: "radius" | "routeros";
      nasDeviceId: string;
      reason: string;
    }
  | {
      ok: false;
      code: "nas_missing" | "nas_inactive" | "nas_ambiguous" | "radius_unavailable" | "unsupported_vendor" | "policy_conflict";
      reason: string;
    };

/**
 * Resolve one subscriber's access authority and owning NAS.
 *
 * An explicit NAS assignment always wins. Otherwise, a site-scoped subscriber
 * must resolve to exactly one active NAS at that site; an unscoped subscriber
 * must resolve to exactly one active NAS in the tenant. We never pick the
 * first router alphabetically.
 */
export function resolveAccessPolicy(input: AccessPolicyInput): AccessPolicyResolution {
  const all = input.nasDevices;
  let nas: AccessPolicyNas | undefined;

  if (input.assignedNasDeviceId) {
    nas = all.find((device) => device.id === input.assignedNasDeviceId);
    if (!nas) {
      return {
        ok: false,
        code: "nas_inactive",
        reason: "The subscriber's assigned NAS is missing or inactive. Select an active router before provisioning.",
      };
    }
  } else {
    const candidates = input.siteId
      ? all.filter((device) => device.isActive && device.siteId === input.siteId)
      : all.filter((device) => device.isActive);
    if (candidates.length === 0) {
      return {
        ok: false,
        code: "nas_missing",
        reason: input.siteId
          ? "No active router is assigned to the subscriber's site."
          : "No active router is registered for this operator.",
      };
    }
    if (candidates.length > 1) {
      return {
        ok: false,
        code: "nas_ambiguous",
        reason: input.siteId
          ? "More than one active router serves this site. Assign the subscriber to a specific router."
          : "More than one active router is registered. Assign the subscriber to a site or a specific router.",
      };
    }
    nas = candidates[0]!;
  }

  if (!nas.isActive) {
    return {
      ok: false,
      code: "nas_inactive",
      reason: "The subscriber's assigned router is inactive. Activate it or assign another router.",
    };
  }

  let authority: "freeradius" | "router_local";
  if (input.requestedAuthority === "freeradius") {
    if (!input.radiusAvailable) {
      return {
        ok: false,
        code: "radius_unavailable",
        reason: "FreeRADIUS was explicitly selected, but no tenant or deployment RADIUS database is configured.",
      };
    }
    if (input.accessType === "hotspot" && input.onlineTimeLimitSeconds > 0) {
      return {
        ok: false,
        code: "policy_conflict",
        reason: "This HotSpot package has a cumulative online-time limit. That policy requires RouterOS-local HotSpot accounting; choose automatic or local RouterOS authority.",
      };
    }
    authority = "freeradius";
  } else if (input.requestedAuthority === "router_local") {
    authority = "router_local";
  } else {
    authority = accountingSourceForSubscription({
      requestedAuthority: input.requestedAuthority,
      accessType: input.accessType,
      onlineTimeLimitSeconds: input.onlineTimeLimitSeconds,
      radiusAvailable: input.radiusAvailable,
      assignedNasDeviceId: input.assignedNasDeviceId,
    }) === "radius" ? "freeradius" : "router_local";
  }

  if (nas.vendor.toLowerCase() !== "mikrotik") {
    return {
      ok: false,
      code: "unsupported_vendor",
      reason: `Network provisioning and RouterOS enforcement are currently implemented for MikroTik, not ${nas.vendor}. This NAS vendor cannot be provisioned by Tenvik yet.`,
    };
  }

  return {
    ok: true,
    authority,
    accountingSource: authority === "freeradius" ? "radius" : "routeros",
    nasDeviceId: nas.id,
    reason: input.requestedAuthority === "automatic"
      ? authority === "router_local"
        ? "Automatic policy selected local RouterOS authentication for this HotSpot/NAS arrangement or because no FreeRADIUS database is configured."
        : "Automatic policy selected the configured FreeRADIUS server."
      : `The operator explicitly selected ${authority === "freeradius" ? "FreeRADIUS" : "local RouterOS"} authentication.`,
  };
}
