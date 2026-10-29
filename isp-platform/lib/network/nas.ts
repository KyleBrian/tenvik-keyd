/**
 * The routers a tenant has, and how the platform reaches them.
 *
 * Three different places need the same two things from a router: the
 * RADIUS shared secret, to authenticate a CoA packet, and the RouterOS
 * password, to log in and read the router's configuration. All three
 * secrets are stored encrypted, and they are decrypted here and nowhere
 * else, so there is one place to look when one of them fails to open.
 */

import { decryptSecret, secretContext } from "@/lib/crypto";

export interface NasTarget {
  id: string;
  name: string;
  nasName: string;
  /** The RADIUS shared secret, decrypted. Empty when none is configured. */
  secret: string;
  coaPort: number;
  vendor: string;
  /** Per-router RouterOS login. Falls back to the environment. */
  routerUsername: string | null;
  /** Per-router RouterOS password, decrypted. Falls back to the environment. */
  routerPassword: string | null;
  /** The address the platform uses to reach the router. */
  ipAddress: string | null;
  /** Why a secret could not be read, when it could not. */
  secretError?: string | null;
}

/** The columns a router row must carry to be turned into a target. */
export interface NasDeviceRow {
  id: string;
  name: string;
  nasName: string;
  radiusSecret: string | null;
  routerUsername: string | null;
  routerPassword: string | null;
  ipAddress: string | null;
  coaPort: number;
  vendor: string;
}

/**
 * The NAS devices a tenant has, with their secrets decrypted.
 *
 * A router whose secret cannot be decrypted is still returned — with an
 * empty secret and the reason attached — because dropping it would hide the
 * problem. One unreadable router must not stop the other routers in the
 * tenant from being disconnected.
 */
export function nasTargetsFrom(
  devices: NasDeviceRow[],
  tenantId: string,
): NasTarget[] {
  return devices.map((d) => {
    let secret = "";
    let secretError: string | null = null;

    if (d.radiusSecret) {
      try {
        secret = decryptSecret(d.radiusSecret, {
          context: secretContext(tenantId, "radius_secret"),
        });
      } catch (err) {
        secretError = err instanceof Error ? err.message : String(err);
      }
    }

    let routerPassword: string | null = null;
    if (d.routerPassword) {
      try {
        routerPassword = decryptSecret(d.routerPassword, {
          context: secretContext(tenantId, "router_password"),
        });
      } catch (err) {
        // The environment credentials may still work, so this is not fatal.
        secretError =
          secretError ?? (err instanceof Error ? err.message : String(err));
      }
    }

    return {
      id: d.id,
      name: d.name,
      nasName: d.nasName,
      secret,
      secretError,
      coaPort: d.coaPort,
      vendor: d.vendor,
      routerUsername: d.routerUsername,
      routerPassword,
      ipAddress: d.ipAddress,
    };
  });
}
