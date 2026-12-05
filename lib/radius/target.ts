/**
 * Where a subscriber's account lives.
 *
 * THE QUESTION
 *
 * A subscriber dials in. Something has to answer. That something is either
 * a FreeRADIUS database the platform writes into, or a MikroTik where
 * the platform writes the account into RouterOS local authentication tables.
 *
 * Both are real. An operator with a FreeRADIUS box has one; an operator
 * using local PPP/Hotspot authentication on MikroTik has the other, and
 * there is no FreeRADIUS database in that picture at all. MikroTik User
 * Manager is a separate RADIUS-server package; RouterOS's `/radius`
 * configuration makes the router a RADIUS client.
 *
 * The platform used to know only the first shape, and an operator in the
 * second shape was told "No FreeRADIUS database is configured for this
 * operator" while their subscribers sat in the platform and could not dial
 * in. The account was on the router all along; nothing said so.
 *
 * THE ORDER
 *
 *   1. When a policy explicitly requires RouterOS-local enforcement, the
 *      platform writes to the selected MikroTik first. HotSpot local users
 *      take precedence over RADIUS users with the same name, and RouterOS
 *      maintains cumulative limit-uptime and limit-bytes counters there.
 *   2. Otherwise, a configured FreeRADIUS database wins.
 *   3. Otherwise, an adopted MikroTik using local PPP/HotSpot authentication.
 *   4. Otherwise, nothing, and a sentence saying what to do about it.
 *
 * The caller sets preferRouter for HotSpot plans with cumulative online-time
 * limits. Other plans retain the configured FreeRADIUS-first behaviour.
 */

import { withTenant } from "@/lib/db";
import { resolveRouter } from "@/lib/network/router-target";
import { resolveRadiusTarget } from "./database";
import { resolveAccessPolicy, type AuthenticationAuthority, type AccessType } from "@/lib/network/access-policy";

export type ProvisioningTarget =
  | {
      kind: "router";
      /** The router's id in the platform. */
      routerId: string;
      /** The router's name, for a message the operator reads. */
      routerName: string;
      /** The address the platform reaches it on. */
      host: string;
      /** The RouterOS login. */
      username: string;
      /** The RouterOS password, decrypted. */
      password: string;
    }
  | { kind: "freeradius"; url: string; shared: boolean; nasDeviceId: string | null }
  | { kind: "none"; reason: string };

/**
 * Work out where this operator's subscribers belong.
 */
export async function resolveProvisioningTarget(
  tenantId: string,
  routerId?: string | null,
  preferRouter = false,
  siteId?: string | null,
): Promise<ProvisioningTarget> {
  const radius = preferRouter
    ? { url: null, shared: false }
    : await resolveRadiusTarget(tenantId);
  if (radius.url) {
    if (routerId) {
      const selected = await withTenant(tenantId, (tx) =>
        tx.nasDevice.findFirst({
          // Credential withdrawal from FreeRADIUS must still work when the
          // remembered NAS has been deactivated. Tenant ownership is the
          // security boundary here; active status governs direct RouterOS.
          where: { id: routerId, tenantId },
          select: { id: true },
        }),
      );
      if (!selected) {
        return {
          kind: "none",
          reason: "The selected router is not registered for this operator.",
        };
      }
    }
    return {
      kind: "freeradius",
      url: radius.url,
      shared: radius.shared,
      nasDeviceId: routerId ?? null,
    };
  }

  if (routerId) {
    const resolved = await resolveRouter(tenantId, routerId);
    if (!resolved.ok) {
      return { kind: "none", reason: resolved.error };
    }
    return {
      kind: "router",
      routerId: resolved.router.id,
      routerName: resolved.router.name,
      host: resolved.router.host,
      username: resolved.router.username,
      password: resolved.router.password,
    };
  }

  const routers = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId, isActive: true, ...(siteId ? { siteId } : {}) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  );

  if (routers.length === 0) {
    return {
      kind: "none",
      reason: siteId
        ? "No active router is assigned to this subscriber's site."
        : "There is nowhere for this subscriber's account to live. Register a MikroTik for this operator, or set a FreeRADIUS database.",
    };
  }

  if (routers.length > 1) {
    return {
      kind: "none",
      reason: siteId
        ? "More than one active router serves this site. Assign the subscriber to a specific router."
        : "More than one active router is registered. Assign the subscriber to a site or a specific router.",
    };
  }

  const resolved = await resolveRouter(tenantId, routers[0]!.id);
  if (!resolved.ok) return { kind: "none", reason: resolved.error };
  return {
    kind: "router",
    routerId: resolved.router.id,
    routerName: resolved.router.name,
    host: resolved.router.host,
    username: resolved.router.username,
    password: resolved.router.password,
  };
}


export interface SubscriptionAccessTarget {
  target: ProvisioningTarget;
  authority: "freeradius" | "router_local" | null;
  accountingSource: "radius" | "routeros" | null;
  reason: string | null;
}

/** Resolve the persisted subscriber policy into a concrete provisioning target. */
export async function resolveSubscriptionProvisioningTarget(
  tenantId: string,
  input: {
    accessType: AccessType;
    authAuthority: AuthenticationAuthority;
    onlineTimeLimitSeconds: number;
    siteId: string | null;
    nasDeviceId: string | null;
  },
): Promise<SubscriptionAccessTarget> {
  // Explicit local authority must not depend on an unused FreeRADIUS
  // connection or credential being available. Resolve RADIUS only when the
  // selected policy may actually use it.
  const radiusPromise = input.authAuthority === "router_local"
    ? Promise.resolve({ url: null, shared: false })
    : resolveRadiusTarget(tenantId);

  const [radius, nasDevices] = await Promise.all([
    radiusPromise,
    withTenant(tenantId, (tx) =>
      tx.nasDevice.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, siteId: true, vendor: true, isActive: true },
      }),
    ),
  ]);

  const policy = resolveAccessPolicy({
    requestedAuthority: input.authAuthority,
    accessType: input.accessType,
    onlineTimeLimitSeconds: input.onlineTimeLimitSeconds,
    radiusAvailable: Boolean(radius.url),
    assignedNasDeviceId: input.nasDeviceId,
    siteId: input.siteId,
    nasDevices,
  });

  if (!policy.ok) {
    return {
      target: { kind: "none", reason: policy.reason },
      authority: null,
      accountingSource: null,
      reason: policy.reason,
    };
  }

  const target = await resolveProvisioningTarget(
    tenantId,
    policy.nasDeviceId,
    policy.authority === "router_local",
    input.siteId,
  );

  if (target.kind === "none") {
    return {
      target,
      authority: policy.authority,
      accountingSource: policy.accountingSource,
      reason: target.reason,
    };
  }

  return {
    target,
    authority: policy.authority,
    accountingSource: policy.accountingSource,
    reason: policy.reason,
  };
}
