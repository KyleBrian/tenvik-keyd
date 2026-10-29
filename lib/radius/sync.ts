/**
 * Keeping FreeRADIUS in step with the platform.
 *
 * The platform is the source of truth. FreeRADIUS's subscriber rows are a
 * projection of it: every write here is derived from the platform's own
 * state, every write is idempotent, and the whole projection can be
 * re-derived by running it again.
 *
 * THAT IS THE ANSWER TO "WHO OWNS A SUBSCRIBER'S RADIUS IDENTITY?"
 *
 * The alternative — FreeRADIUS querying the platform's database through
 * its sql module — was considered and rejected:
 *
 *   * Every subscriber table in the platform has row-level security bound
 *     to app.tenant_id. A FreeRADIUS sql module reading that database has
 *     either to bypass the policies — a cross-tenant hole in the database
 *     that holds every subscriber's details — or to be given a special
 *     read-only role plus a tenant discriminator in every query, which is
 *     the same hole with more steps.
 *
 *   * FreeRADIUS's own database is what decouples a customer's login from
 *     the platform being up. Making every PPPoE dial depend on a remote
 *     API's database being reachable and fast is a worse failure mode than
 *     a projection that can be reconciled.
 *
 *   * The connection already exists. The accounting reader opens the
 *     FreeRADIUS database to read radacct, so nothing new has to be
 *     deployed or configured to write to it as well.
 *
 * The cost of this answer — two databases that can disagree — is paid for
 * by making the platform authoritative and the projection rebuildable.
 */

import { PrismaClient } from "@prisma/client";
import { withTenant } from "@/lib/db";
import { readCredential } from "@/lib/credentials";
import { projectPlanToAttributes, radiusGroupFor, type RadiusAttribute } from "@/lib/radius/provisioner";
import {
  isSharedRadiusDatabase,
  radiusUsernameFor,
  tenantPrefix,
} from "@/lib/radius/username";
import {
  PostgresRadiusSubscriberWriter,
  type RadiusSubscriberWriter,
} from "@/lib/radius/radcheck";

/**
 * The outcome of a sync.
 *
 * A failure here is not an exception to be swallowed: it means a subscriber
 * in the platform cannot authenticate, and the operator has to be told.
 */
export interface RadiusSyncResult {
  ok: boolean;
  /** The username as it exists inside FreeRADIUS. */
  username: string | null;
  /** Why it could not be done. */
  reason: string | null;
}

/**
 * The FreeRADIUS database for a tenant, and whether it is shared.
 *
 * A tenant that has set their own database has one to themselves. A tenant
 * that has not is on the deployment-wide RADIUS_DB_URL, which every other
 * tenant without one is also on — so their usernames are namespaced.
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
  client: PrismaClient = new PrismaClient(),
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

/**
 * The group a subscriber belongs to, scoped the same way the username is.
 *
 * On a shared FreeRADIUS, two operators can both have a plan called
 * "plan-5m". Without scoping, one operator's group attributes would
 * overwrite the other's, and the wrong subscriber would get the wrong
 * speed.
 *
 * The prefix is the SAME one the username uses, from the same function, so
 * that every row belonging to one operator carries the same prefix. Two
 * different derivations would still be safe, but an operator looking at a
 * FreeRADIUS database would see "d0452f51.acc0001" and "a2b4ee06.plan-5m"
 * and have no way to know they were the same tenant.
 */
export function scopedGroupName(
  tenantId: string,
  groupName: string,
  shared: boolean,
): string {
  if (!shared) return groupName;
  return `${tenantPrefix(tenantId)}.${groupName}`;
}

/**
 * Write a subscription into FreeRADIUS.
 *
 * Everything it needs is read from the platform: the plan's attributes,
 * the group, the subscriber's password. Nothing is passed in by the
 * caller, so there is no way to write a subscriber that disagrees with the
 * platform's own record of them.
 */
export async function syncSubscriptionToRadius(
  tenantId: string,
  subscriptionId: string,
): Promise<RadiusSyncResult> {
  const target = await resolveRadiusTarget(tenantId);
  if (!target.url) {
    return {
      ok: false,
      username: null,
      reason:
        "No FreeRADIUS database is configured for this operator. Set one, " +
        "or set RADIUS_DB_URL for the deployment.",
    };
  }

  const subscription = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { plan: true },
    }),
  );

  if (!subscription) {
    return {
      ok: false,
      username: null,
      reason: `Subscription ${subscriptionId} was not found for this operator.`,
    };
  }

  const password = readCredential(
    tenantId,
    "radius_password",
    subscription.radiusPassword,
  );

  const username = radiusUsernameFor(
    tenantId,
    subscription.radiusUsername,
    target.shared,
  );

  // A subscriber who is not in service must not be written into
  // FreeRADIUS.
  //
  // The writer replaces the password row, so writing a suspended
  // subscriber RESTORES their access: the update matches no row, the
  // insert puts the password back, and they can dial in again. Any
  // provisioning job that ran after a suspension would quietly undo it.
  //
  // So a subscription that is not in service is suspended in FreeRADIUS
  // rather than written — the password row is removed and they cannot
  // authenticate.
  const inService = subscription.status === "active" || subscription.status === "grace";
  if (!inService) {
    const writer = PostgresRadiusSubscriberWriter.forUrl(target.url);
    await writer.suspendSubscriber(username);
    return {
      ok: true,
      username,
      reason: null,
    };
  }

  if (!password) {
    // A subscriber with no password cannot authenticate, and writing a row
    // with an empty password would produce a subscriber who appears to
    // exist in FreeRADIUS and is rejected for reasons nobody can see.
    return {
      ok: false,
      username,
      reason:
        `Subscriber ${subscription.radiusUsername} has no PPPoE password set. ` +
        "Set one before provisioning.",
    };
  }

  const attributes: RadiusAttribute[] = projectPlanToAttributes(
    {
      downloadKbps: subscription.plan.downloadKbps,
      uploadKbps: subscription.plan.uploadKbps,
      dataCapBytes: subscription.plan.dataCapBytes,
    },
    subscription.plan.radiusVendor === "cisco"
      ? "cisco"
      : subscription.plan.radiusVendor === "wISPr"
        ? "wISPr"
        : "mikrotik",
  );

  const groupName = scopedGroupName(
    tenantId,
    radiusGroupFor(subscription.plan.radiusGroup, subscription.isTrial),
    target.shared,
  );

  const writer = PostgresRadiusSubscriberWriter.forUrl(target.url);
  await writer.writeSubscriber({
    username,
    password,
    groupName,
    attributes,
  });

  return { ok: true, username, reason: null };
}

/**
 * Stop a subscriber authenticating.
 *
 * The platform's own record is left alone — this only takes the row out
 * of FreeRADIUS. The subscriber is suspended in the platform by a
 * different step; this is the part that makes it take effect on the
 * router.
 */
export async function suspendSubscriptionInRadius(
  tenantId: string,
  subscriptionId: string,
): Promise<RadiusSyncResult> {
  const target = await resolveRadiusTarget(tenantId);
  if (!target.url) {
    return {
      ok: false,
      username: null,
      reason: "No FreeRADIUS database is configured for this operator.",
    };
  }

  const subscription = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      select: { radiusUsername: true },
    }),
  );

  if (!subscription) {
    return {
      ok: false,
      username: null,
      reason: `Subscription ${subscriptionId} was not found for this operator.`,
    };
  }

  const username = radiusUsernameFor(
    tenantId,
    subscription.radiusUsername,
    target.shared,
  );

  const writer = PostgresRadiusSubscriberWriter.forUrl(target.url);
  await writer.suspendSubscriber(username);

  return { ok: true, username, reason: null };
}
