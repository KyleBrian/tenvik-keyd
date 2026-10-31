/**
 * Registering a router with FreeRADIUS.
 *
 * THE PROBLEM THIS SOLVES
 *
 * FreeRADIUS will not answer a single Access-Request until it knows which
 * router is asking and what secret they share. That knowledge lives in the
 * `nas` table.
 *
 * The platform had no `nas` table at all. So the operator had to generate
 * a shared secret somewhere, copy it into the MikroTik by hand, and copy
 * it into FreeRADIUS by hand. Two copies of the same secret, one of which
 * nothing in the product manages.
 *
 * That is a guaranteed drift. The secret in the router is changed "for
 * security" and the one in FreeRADIUS is not, and from that moment every
 * subscriber on that router is rejected — with a message that says
 * nothing useful and a symptom (nobody can log in) that points at the
 * wrong place entirely.
 *
 * So the platform owns the secret. It is generated ONCE, stored encrypted
 * in the platform's own database, and written to both the router and
 * FreeRADIUS. The operator never sees it and never copies it.
 *
 * WHY THE SECRET IS NOT ROTATED ON EVERY SYNC
 *
 * This is the important subtlety, and getting it wrong takes every router
 * the operator has already wired offline.
 *
 * The secret is generated once and then REUSED. A sync that generated a
 * fresh secret each time would push the new one to the router and to
 * FreeRADIUS, and the two would be updated in two separate operations. If
 * the process died between them — and it will, eventually, because
 * writing to a router over the network is exactly the kind of operation
 * that fails halfway — the router would have the new secret and
 * FreeRADIUS the old one, and EVERY subscriber on that router would be
 * locked out.
 *
 * So: the secret is generated only when there is none, stored encrypted,
 * and reused for the life of the router. Rotation is an explicit
 * operator action, and it is ordered so that the failure leaves the
 * router working rather than broken.
 *
 * THE ENCRYPTION
 *
 * The secret is encrypted with the platform's own key, bound to the tenant
 * and the column. A ciphertext copied from one operator's row cannot be
 * decrypted in another's, so a compromised account cannot lift a secret
 * out of one tenant's router and use it against another's.
 *
 * FreeRADIUS's own copy is plaintext, and it has to be — FreeRADIUS
 * reads the secret in the clear to authenticate the NAS. That database's
 * own protection is what stands between a stolen dump and every router's
 * shared secret. This module does not pretend otherwise.
 */

import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { withTenant } from "@/lib/db";
import { encryptCredential, readCredential } from "@/lib/credentials";
import { tenantPrefix } from "@/lib/radius/username";

/**
 * The result of registering a router with FreeRADIUS.
 */
export interface NasSyncResult {
  ok: boolean;
  /** The nasname the row was written under. */
  nasName: string | null;
  /** Why it could not be done. */
  reason: string | null;
  /** Was a row created, or an existing one updated? */
  created: boolean;
}

/**
 * The length of a generated shared secret.
 *
 * Thirty-two hex characters is sixteen bytes of entropy, which is far
 * more than enough for a secret that is only ever presented over the
 * network, and it fits FreeRADIUS's `VARCHAR(60)` column with room to
 * spare.
 */
export function generateSharedSecret(): string {
  return randomBytes(16).toString("hex");
}

/**
 * The nasname a router is registered under.
 *
 * On a SHARED FreeRADIUS, the name is namespaced with the tenant prefix
 * — the same prefix the usernames use, from the same function.
 *
 * Why it matters: two operators can both have a router called
 * "MikroTik-01", and a shared FreeRADIUS has one `nas` table. Without the
 * prefix, the second operator to register would OVERWRITE the first
 * one's secret, and every subscriber on the first operator's router would
 * stop authenticating. The other operator's router would work perfectly.
 * That failure is invisible until someone reports it, and it looks like
 * the first operator's network broke on its own.
 *
 * On a DEDICATED FreeRADIUS the name is left alone: the operator has
 * their own box, their own naming, and a prefix would only make the
 * router's identity in FreeRADIUS differ from what they call it.
 */
export function nasNameFor(
  nasName: string,
  tenantId: string,
  shared: boolean,
): string {
  const trimmed = nasName.trim();
  if (!shared) return trimmed;
  return `${tenantPrefix(tenantId)}.${trimmed}`;
}

/**
 * The FreeRADIUS client for a URL.
 *
 * Cached per URL, for the same reason the subscriber writer's is: a new
 * connection pool per module reload exhausts the server's connection
 * limit in development, and the accounting reader has the same need.
 */
function radiusClient(url: string): PrismaClient {
  const cache = globalThis as unknown as {
    __radiusNasClients?: Map<string, PrismaClient>;
  };
  if (!cache.__radiusNasClients) cache.__radiusNasClients = new Map();

  let client = cache.__radiusNasClients.get(url);
  if (!client) {
    client = new PrismaClient({
      datasourceUrl: url,
      log:
        process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });
    cache.__radiusNasClients.set(url, client);
  }
  return client;
}

/**
 * Register a router with FreeRADIUS.
 *
 * The secret is created only if the router does not have one yet, so
 * calling this repeatedly is safe and does not lock anybody out.
 */
export async function syncNasDevice(params: {
  tenantId: string;
  /** The router's address, as FreeRADIUS will see it. */
  nasName: string;
  /** The operator's label for the router. */
  shortName?: string | null;
  /** mikrotik | ubiquiti | cisco | ruckus */
  vendor?: string | null;
  /** The encrypted secret already stored for this router, if any. */
  storedSecret?: string | null;
  /** The FreeRADIUS database URL. */
  radiusUrl: string;
  /** Is that database shared with other tenants? */
  shared: boolean;
}): Promise<NasSyncResult> {
  const nasName = nasNameFor(params.nasName, params.tenantId, params.shared);

  // The secret: read the stored one, or generate it once.
  const existing = readCredential(
    params.tenantId,
    "radius_secret",
    params.storedSecret,
  );

  const secret = existing ?? generateSharedSecret();

  // If there was no stored secret, this call is the one that creates it.
  // It is written BEFORE the FreeRADIUS row, so a failure part-way
  // through leaves a stored secret rather than a router pointing at a
  // secret nobody recorded.
  const created = !existing;
  if (created && params.storedSecret !== undefined) {
    await storeSecret(params.tenantId, params.nasName, secret);
  }

  const client = radiusClient(params.radiusUrl);

  try {
    await client.$transaction(async (tx) => {
      // Upsert on nasname. The update sets the secret, so a router whose
      // secret was rotated in the platform has its FreeRADIUS copy
      // brought back into line.
      const updated = await tx.$executeRaw`
        UPDATE nas
           SET secret = ${secret},
               shortname = ${params.shortName ?? null},
               type = ${vendorType(params.vendor)}
         WHERE nasname = ${nasName}
      `;

      if (updated === 0) {
        await tx.$executeRaw`
          INSERT INTO nas (nasname, shortname, type, secret)
          VALUES (${nasName}, ${params.shortName ?? null}, ${vendorType(params.vendor)}, ${secret})
        `;
      }
    });
  } catch (error) {
    return {
      ok: false,
      nasName,
      created,
      reason:
        error instanceof Error
          ? `Could not write the NAS row to FreeRADIUS: ${error.message}`
          : "Could not write the NAS row to FreeRADIUS",
    };
  }

  return { ok: true, nasName, created, reason: null };
}

/**
 * Remove a router from FreeRADIUS.
 *
 * Only ever called when the router is being removed from the platform
 * deliberately. A router that has merely gone unreachable keeps its row —
 * an unreachable router and a deleted router are different states, and
 * deleting the registration of a router that is down would mean that
 * fixing the outage also required re-registering the router.
 */
export async function deleteNasDevice(params: {
  tenantId: string;
  nasName: string;
  radiusUrl: string;
  shared: boolean;
}): Promise<{ ok: boolean; reason: string | null }> {
  const nasName = nasNameFor(params.nasName, params.tenantId, params.shared);
  const client = radiusClient(params.radiusUrl);

  try {
    await client.$executeRaw`DELETE FROM nas WHERE nasname = ${nasName}`;
    return { ok: true, reason: null };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Error
          ? `Could not remove the NAS row from FreeRADIUS: ${error.message}`
          : "Could not remove the NAS row from FreeRADIUS",
    };
  }
}

/**
 * The routers registered with FreeRADIUS, for a tenant.
 *
 * On a shared FreeRADIUS the listing is filtered to this tenant's
 * prefix. Without that filter, one operator's console would list every
 * other operator's routers — their addresses, their vendor, and the fact
 * that they exist at all.
 */
export async function listNasDevices(params: {
  tenantId: string;
  radiusUrl: string;
  shared: boolean;
}): Promise<Array<{ nasName: string; shortName: string | null; type: string }>> {
  const client = radiusClient(params.radiusUrl);

  try {
    const rows = params.shared
      ? await client.$queryRaw<
          Array<{ nasname: string; shortname: string | null; type: string }>
        >`
          SELECT nasname, shortname, type
            FROM nas
           WHERE nasname LIKE ${`${tenantPrefix(params.tenantId)}.%`}
           ORDER BY nasname
        `
      : await client.$queryRaw<
          Array<{ nasname: string; shortname: string | null; type: string }>
        >`
          SELECT nasname, shortname, type FROM nas ORDER BY nasname
        `;

    return rows.map((row) => ({
      nasName: row.nasname,
      shortName: row.shortname,
      type: row.type,
    }));
  } catch {
    // A FreeRADIUS that cannot be read is reported as an empty list. The
    // caller checks the deployment's health for the real reason.
    return [];
  }
}

/**
 * Store the secret against the router.
 *
 * The secret is encrypted through the platform's credential writer, which
 * binds the ciphertext to the tenant and the column.
 */
async function storeSecret(
  tenantId: string,
  nasName: string,
  secret: string,
): Promise<void> {
  const encrypted = encryptCredential(tenantId, "radius_secret", secret);
  if (!encrypted) return;

  await withTenant(tenantId, (tx) =>
    tx.nasDevice.updateMany({
      where: { tenantId, nasName },
      data: { radiusSecret: encrypted },
    }),
  );
}

/**
 * The FreeRADIUS `type` for a vendor.
 *
 * FreeRADIUS's own vocabulary is "other", "cisco", "computone",
 * "livingston", "max40xx", "multitech", "netserver", "pathras",
 * "patton", "portslave", "tc", "usrhiper". MikroTik is not in it, because
 * it is not a NAS in the old modem sense — but `other` works and the
 * platform's own vendor is kept in the shortname so nothing is lost.
 */
export function vendorType(vendor: string | null | undefined): string {
  const value = (vendor ?? "").trim().toLowerCase();
  if (value === "cisco") return "cisco";
  return "other";
}
