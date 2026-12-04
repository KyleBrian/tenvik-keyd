/**
 * The username a subscriber has inside FreeRADIUS.
 *
 * WHY THIS IS NOT JUST THE ACCOUNT NUMBER
 *
 * `subscription.radius_username` is unique per tenant, not per deployment.
 * Two operators can both have a subscriber called "acc0001" — that is
 * normal, an account number means nothing outside the operator that issued
 * it.
 *
 * If both operators' subscribers are written into the same FreeRADIUS
 * database, they are the same row. One operator's subscriber could then
 * authenticate on the other's router, and their usage would land on the
 * wrong account. That is a cross-tenant leak, and it is the kind of bug
 * that only shows up once two operators are live.
 *
 * So the username is namespaced, but ONLY when the FreeRADIUS database is
 * actually shared:
 *
 *   * A tenant with its own FreeRADIUS database has a database to
 *     themselves, so their subscribers keep their plain account numbers.
 *     The subscriber types what they expect.
 *   * A tenant on the deployment-wide FreeRADIUS shares it with everyone
 *     else, so their usernames carry a tenant prefix.
 *
 * Both the writer and the accounting reader go through this one function.
 * That is the point of putting it here: if the two disagreed about what a
 * subscriber's username is, the writer would create a row the reader could
 * never find, and the usage would silently never arrive.
 */

import { createHash } from "node:crypto";

/**
 * The prefix that tells one operator's subscribers from another's.
 *
 * It is derived from the tenant id rather than being stored, so it cannot
 * drift from the id, and it is short because it goes in every username in
 * a shared FreeRADIUS database.
 *
 * Eight hex characters is four bytes. The chance of two different tenant
 * ids sharing a prefix is negligible for any realistic number of
 * operators, and a collision would show up as one subscriber failing to
 * authenticate rather than as a silent data leak.
 */
export function tenantPrefix(tenantId: string): string {
  return createHash("sha256").update(tenantId).digest("hex").slice(0, 8);
}

/**
 * A distinct RADIUS identity for each prepaid M-Pesa purchase.
 *
 * A phone number identifies the customer, not a subscription. Reusing only
 * its last nine digits would collide with the tenant-unique subscription
 * username constraint on every later purchase by that customer.
 */
export function hotspotPurchaseRadiusUsername(
  phone: string,
  subscriptionId: string,
): string {
  const digits = phone.replace(/\D/g, "");
  const compactId = subscriptionId.replace(/-/g, "").toLowerCase();
  if (digits.length < 9 || !/^[0-9a-f]{32}$/.test(compactId)) {
    throw new Error("A valid phone number and subscription ID are required.");
  }
  return `hs${digits.slice(-9)}-${compactId}`;
}

/**
 * Is this tenant's FreeRADIUS database shared with other tenants?
 *
 * A tenant that has set its own database has one to themselves. A tenant
 * that has not is on the deployment-wide RADIUS_DB_URL, which every other
 * tenant without one is also on.
 */
export function isSharedRadiusDatabase(tenantRadiusDatabaseUrl: string | null): boolean {
  return !tenantRadiusDatabaseUrl || tenantRadiusDatabaseUrl.trim().length === 0;
}

/**
 * The username a subscriber has inside FreeRADIUS.
 *
 * @param tenantId      the operator the subscriber belongs to
 * @param radiusUsername the subscriber's own username, usually the account number
 * @param shared        whether the FreeRADIUS database is shared with other tenants
 */
export function radiusUsernameFor(
  tenantId: string,
  radiusUsername: string,
  shared: boolean,
): string {
  if (!shared) return radiusUsername;
  return `${tenantPrefix(tenantId)}.${radiusUsername}`;
}

/**
 * A HotSpot retry can provision either to a local RouterOS account or to
 * FreeRADIUS. The database's shared flag matters only for the latter.
 */
export function hotspotProvisioningUsername(
  tenantId: string,
  radiusUsername: string,
  target: { kind: "router" } | { kind: "freeradius"; shared: boolean },
): string {
  return target.kind === "router"
    ? radiusUsername
    : radiusUsernameFor(tenantId, radiusUsername, target.shared);
}

/**
 * The reverse: the platform's own username for a username seen in
 * FreeRADIUS.
 *
 * The accounting reader sees usernames in radacct. It has to map them back
 * to the platform's usernames, and it has to do it the same way the writer
 * named them.
 *
 * Returns null when the username is not one of ours — a row in a shared
 * FreeRADIUS belonging to an operator this deployment does not serve, or a
 * row from before the namespacing was introduced.
 */
export function platformUsernameFor(
  tenantId: string,
  radiusUsername: string,
  shared: boolean,
): string | null {
  if (!shared) return radiusUsername;

  const prefix = `${tenantPrefix(tenantId)}.`;
  if (!radiusUsername.startsWith(prefix)) return null;
  return radiusUsername.slice(prefix.length);
}
