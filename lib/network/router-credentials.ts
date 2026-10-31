/**
 * Reading a router's stored password.
 *
 * WHAT THIS EXISTS TO PREVENT
 *
 * A router's password is written to the database as ciphertext, bound to
 * the tenant and the column. Any code that reads the row and hands the
 * value straight to the RouterOS client is presenting "enc:v1:..." to the
 * router as the password.
 *
 * That fails with an authentication error, and the failure is
 * indistinguishable from "the router is refusing us" — so the operator
 * is told their network is down when the fault is entirely in the
 * platform. It is the kind of bug that costs a day: the routers work
 * perfectly from a browser, and nothing the operator does makes the
 * platform's features work.
 *
 * So the decryption happens in ONE place, and every caller uses it.
 *
 * WHY THE ENVIRONMENT IS STILL A FALLBACK
 *
 * Because a router registered before the platform stored per-device
 * credentials has no stored password at all. The deployment-wide
 * ROUTEROS_USER and ROUTEROS_PASSWORD are the fallback for those, and
 * they are not encrypted because they are not in the database.
 *
 * WHY A DECRYPTION FAILURE IS NOT AN EXCEPTION
 *
 * Because the usual cause is a rotated encryption key, and that is a
 * deployment fault rather than a router fault. Returning null makes the
 * caller report "no credentials are configured", which is a statement
 * the operator can act on; throwing makes it a 500, which they cannot.
 */

import { readCredential } from "../credentials";

/**
 * The password to authenticate to a router with.
 *
 * Returns null when there is no usable credential — neither a stored one
 * nor an environment one.
 */
export function readRouterPassword(
  tenantId: string,
  storedPassword: string | null | undefined,
  storedUsername: string | null | undefined,
): string | null {
  if (storedPassword) {
    try {
      return readCredential(tenantId, "router_password", storedPassword);
    } catch {
      // The credential cannot be read. The caller reports it as
      // "not configured", which is the truth as far as the operator can
      // act on.
      return null;
    }
  }

  // No stored password. If there is a stored username then this router
  // was configured for per-device credentials and one of them is
  // missing, so the environment must NOT be used — the operator's
  // environment credentials are for the other routers.
  if (storedUsername) return null;

  return process.env.ROUTEROS_PASSWORD ?? null;
}
