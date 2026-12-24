/**
 * Reaching a router.
 *
 * Three things need the same six answers: the address, the RouterOS login,
 * the RADIUS shared secret, and the tenant's RADIUS server. Every one of
 * them is stored encrypted or comes from the environment, and every one of
 * them can be missing or unreadable for a different reason.
 *
 * So the resolution lives here, once. A route that wants to talk to a
 * router asks for a target and gets either a usable one or a sentence
 * that says what is wrong, and it never has to work out the fallbacks
 * itself. Two routes that resolve a router differently is how one of them
 * ends up logging in with the wrong password.
 */

import { withTenant } from "@/lib/db";
import { nasTargetsFrom } from "./nas";

/** A router the platform can actually log in to. */
export interface ResolvedRouter {
  id: string;
  name: string;
  nasName: string;
  /** The address the platform reaches the router on. */
  host: string;
  coaPort: number;
  apiPort: number;
  /** The RADIUS server this router should use, if one is known. */
  radiusServerIp: string | null;
  /** The RouterOS login. */
  username: string;
  /** The RouterOS password, decrypted. */
  password: string;
  /** The RADIUS shared secret, decrypted. Empty when none is configured. */
  secret: string;
  /** Why a secret could not be read, when it could not. */
  secretError: string | null;
}

/** A router the platform cannot reach, and why. */
export interface RouterResolutionFailure {
  ok: false;
  error: string;
  status: number;
  detail: string | null;
}

export type RouterResolution =
  | { ok: true; router: ResolvedRouter }
  | RouterResolutionFailure;

/**
 * Direct RouterOS TCP is permitted only for routers without a connector
 * binding. A binding remains authoritative even while its connector is
 * offline or revoked; callers must not silently fall back to Vercel sockets.
 */
export async function directRouterAccessFailure(
  tenantId: string,
  nasDeviceId: string,
): Promise<RouterResolutionFailure | null> {
  const binding = await withTenant(tenantId, (tx) =>
    tx.routerConnectorBinding.findFirst({
      where: { tenantId, nasDeviceId },
      select: { connector: { select: { name: true } } },
    }),
  );
  if (!binding) return null;
  return {
    ok: false,
    error: `This router is bound to the local connector "${binding.connector.name}". Direct cloud RouterOS access is disabled for connector-bound routers.`,
    status: 409,
    detail: "Use a supported connector operation, or restore the connector's online status before retrying.",
  };
}

/**
 * Resolve a tenant's router into something the platform can log in to.
 *
 * The order of the checks is the order of what an operator can fix. The
 * router not being registered, then the credentials being absent, then the
 * secret being unreadable — each one is a different thing to go and do.
 */
export async function resolveRouter(
  tenantId: string,
  nasDeviceId: string,
): Promise<RouterResolution> {
  const row = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        ipAddress: true,
        coaPort: true,
        apiPort: true,
        vendor: true,
        radiusServerIp: true,
      },
    }),
  );

  if (!row) {
    return {
      ok: false,
      error: "that router is not registered",
      status: 404,
      detail: null,
    };
  }

  const directAccessFailure = await directRouterAccessFailure(tenantId, nasDeviceId);
  if (directAccessFailure) return directAccessFailure;

  if (row.vendor.toLowerCase() !== "mikrotik") {
    return {
      ok: false,
      error: `Tenvik currently supports MikroTik RouterOS only; ${row.vendor} has no network-management adapter.`,
      status: 400,
      detail: null,
    };
  }

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { radiusServerIp: true },
    }),
  );

  const target = nasTargetsFrom([row], tenantId)[0]!;

  // The router's own credentials, or the environment ones for a router that
  // was registered before the platform stored them.
  const username = target.routerUsername ?? process.env.ROUTEROS_USER ?? null;
  const password = target.routerPassword ?? process.env.ROUTEROS_PASSWORD ?? null;

  if (!username || !password) {
    return {
      ok: false,
      error:
        "no RouterOS credentials are available for this router. Set them on the router, or set ROUTEROS_USER and ROUTEROS_PASSWORD.",
      status: 400,
      detail: null,
    };
  }

  return {
    ok: true,
    router: {
      id: row.id,
      name: row.name,
      nasName: row.nasName,
      host: row.ipAddress ?? row.nasName,
      coaPort: row.coaPort,
      apiPort: row.apiPort,
      radiusServerIp: row.radiusServerIp ?? tenant?.radiusServerIp ?? null,
      username,
      password,
      secret: target.secret,
      secretError: target.secretError ?? null,
    },
  };
}
