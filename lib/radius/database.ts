/**
 * The FreeRADIUS database for a tenant.
 *
 * A tenant that has set their own database has one to themselves. A tenant
 * that has not is on the deployment-wide RADIUS_DB_URL, which every other
 * tenant without one is also on — so their usernames are namespaced.
 *
 * This lives on its own because two things need it and one of them needs
 * the other: the provisioner writes into the database, and the thing that
 * decides WHERE a subscriber is written needs to know whether there is a
 * database at all. A module that imported the other would close a loop.
 */

import { withTenant } from "@/lib/db";
import { readCredential } from "@/lib/credentials";

/**
 * The FreeRADIUS database for a tenant, and whether it is shared.
 */
export interface RadiusTarget {
  /** The database URL, or null when FreeRADIUS is not configured at all. */
  url: string | null;
  /** Is this database shared with other tenants? */
  shared: boolean;
}

/**
 * Work out which FreeRADIUS database a tenant's subscribers belong in.
 */
export async function resolveRadiusTarget(
  tenantId: string,
): Promise<RadiusTarget> {
  const own = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { radiusDatabaseUrl: true },
    }),
  );

  const ownUrl = readCredential(
    tenantId,
    "radius_database_url",
    own?.radiusDatabaseUrl,
  );

  if (ownUrl) {
    return { url: ownUrl, shared: false };
  }

  const shared =
    process.env.RADIUS_DB_URL ??
    process.env.FREERADIUS_DATABASE_URL ??
    process.env.RADIUS_DATABASE_URL;

  const trimmed = typeof shared === "string" ? shared.trim() : "";
  return {
    url: trimmed.length > 0 ? trimmed : null,
    shared: true,
  };
}
