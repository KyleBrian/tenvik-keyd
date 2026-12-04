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
      where: { tenantId, isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  );

  if (routers.length === 0) {
    return {
      kind: "none",
      reason:
        "There is nowhere for this subscriber's account to live. Register a " +
        "MikroTik for this operator, or set a FreeRADIUS database.",
    };
  }

  for (const row of routers) {
    const resolved = await resolveRouter(tenantId, row.id);
    if (resolved.ok) {
      return {
        kind: "router",
        routerId: resolved.router.id,
        routerName: resolved.router.name,
        host: resolved.router.host,
        username: resolved.router.username,
        password: resolved.router.password,
      };
    }
  }

  return {
    kind: "none",
    reason:
      "The routers this operator has registered cannot be reached. Check the " +
      "RouterOS credentials on the network page.",
  };
}
