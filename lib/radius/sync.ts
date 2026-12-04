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

import type { Prisma } from "@prisma/client";
import { withTenant } from "@/lib/db";
import { readCredential } from "@/lib/credentials";
import { projectPlanToAttributes, radiusGroupFor, type RadiusAttribute } from "@/lib/radius/provisioner";
import {
  radiusUsernameFor,
  tenantPrefix,
} from "@/lib/radius/username";
import {
  PostgresRadiusSubscriberWriter,
} from "@/lib/radius/radcheck";
import {
  resolveProvisioningTarget,
  type ProvisioningTarget,
} from "@/lib/radius/target";
import { setAccountEnabled, writeAccount } from "@/lib/radius/router-writer";
import { RouterOsClient } from "@/lib/network/routeros";
import { resolveRouter } from "@/lib/network/router-target";
import { profileNameFor, writeProfile } from "@/lib/network/mikrotik-profiles";
import { toMikrotikRateLimit } from "@/lib/ledger/ledger";

export {
  resolveRadiusTarget,
  type RadiusTarget,
} from "@/lib/radius/database";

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
 * Write a subscription into the network.
 *
 * Everything it needs is read from the platform: the plan's attributes,
 * the group, the subscriber's password. Nothing is passed in by the
 * caller, so there is no way to write a subscriber that disagrees with the
 * platform's own record of them.
 *
 * WHERE IT GOES DEPENDS ON THE OPERATOR'S NETWORK
 *
 * A FreeRADIUS database, when one is configured: the subscriber row goes
 * into radcheck, the reply attributes into radreply, the group into
 * radusergroup.
 *
 * A MikroTik, when there is no FreeRADIUS database: the account goes
 * into the router's own tables, `/ppp secret` for the fixed side and
 * `/ip hotspot user` for the hotspot side, pointed at the plan's profile.
 * That is where a router running its own RADIUS server looks for its
 * users, and it is the only place the account can be for that operator.
 */
async function recordProvisioningOutcome(
  tenantId: string,
  subscriptionId: string,
  nasDeviceId: string | null,
  result: RadiusSyncResult,
): Promise<void> {
  const subscription = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { plan: true },
    }),
  );
  if (!subscription) return;

  const inService =
    subscription.status === "active" || subscription.status === "grace";
  const attributes: RadiusAttribute[] = inService
    ? projectPlanToAttributes(
        {
          downloadKbps: subscription.plan.downloadKbps,
          uploadKbps: subscription.plan.uploadKbps,
          dataCapBytes: subscription.plan.dataCapBytes,
          hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes,
          accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
          mikrotikProfile: profileNameFor(subscription.plan),
          maxDevices: subscription.plan.maxDevices,
        },
        subscription.plan.radiusVendor === "cisco"
          ? "cisco"
          : subscription.plan.radiusVendor === "wISPr"
            ? "wISPr"
            : "mikrotik",
      )
    : [];

  await withTenant(tenantId, (tx) =>
    tx.radiusProvision.upsert({
      where: { subscriptionId },
      create: {
        tenantId,
        subscriptionId,
        nasDeviceId,
        attributes: attributes as unknown as Prisma.InputJsonValue,
        state: result.ok ? "applied" : "failed",
        appliedAt: result.ok ? new Date() : null,
        lastError: result.ok ? null : result.reason,
        attempts: 1,
      },
      update: {
        nasDeviceId,
        attributes: attributes as unknown as Prisma.InputJsonValue,
        state: result.ok ? "applied" : "failed",
        appliedAt: result.ok ? new Date() : null,
        lastError: result.ok ? null : result.reason,
        attempts: { increment: 1 },
      },
    }),
  );
}

export async function syncSubscriptionToRadius(
  tenantId: string,
  subscriptionId: string,
  routerId?: string | null,
): Promise<RadiusSyncResult> {
  const policy = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      select: {
        accessType: true,
        nasDeviceId: true,
        plan: { select: { onlineTimeLimitSeconds: true } },
      },
    }),
  );
  if (!policy) {
    return {
      ok: false,
      username: null,
      reason: `Subscription ${subscriptionId} was not found for this operator.`,
    };
  }

  // RouterOS local HotSpot users maintain cumulative limit-uptime counters
  // across sessions. Prefer the router for this policy even if a shared
  // FreeRADIUS database is configured; local HotSpot users take precedence
  // over RADIUS on RouterOS. Other plans retain the configured target order.
  const preferRouter =
    policy.accessType === "hotspot" &&
    (policy.plan.onlineTimeLimitSeconds > 0 || Boolean(policy.nasDeviceId));
  const target = await resolveProvisioningTarget(
    tenantId,
    routerId ?? policy.nasDeviceId,
    preferRouter,
  );

  if (target.kind === "none") {
    return { ok: false, username: null, reason: target.reason };
  }

  if (target.kind === "router") {
    const result = await syncSubscriptionToRouter(tenantId, subscriptionId, target);
    await recordProvisioningOutcome(tenantId, subscriptionId, target.routerId, result);
    return result;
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
    const result = { ok: true, username, reason: null };
    await recordProvisioningOutcome(tenantId, subscriptionId, target.nasDeviceId, result);
    return result;
  }

  if (!password) {
    // A subscriber with no password cannot authenticate, and writing a row
    // with an empty password would produce a subscriber who appears to
    // exist in FreeRADIUS and is rejected for reasons nobody can see.
    const result = {
      ok: false,
      username,
      reason:
        `Subscriber ${subscription.radiusUsername} has no PPPoE password set. ` +
        "Set one before provisioning.",
    };
    await recordProvisioningOutcome(tenantId, subscriptionId, target.nasDeviceId, result);
    return result;
  }

  const attributes: RadiusAttribute[] = projectPlanToAttributes(
    {
      downloadKbps: subscription.plan.downloadKbps,
      uploadKbps: subscription.plan.uploadKbps,
      dataCapBytes: subscription.plan.dataCapBytes,
      hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes,
      accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
      mikrotikProfile: profileNameFor(subscription.plan),
      maxDevices: subscription.plan.maxDevices,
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

  const result = { ok: true, username, reason: null };
  await recordProvisioningOutcome(tenantId, subscriptionId, target.nasDeviceId, result);
  return result;
}

/**
 * Write a subscription onto a MikroTik.
 *
 * The account is written into the router's own tables and pointed at the
 * plan's profile, so the speed the customer bought is the speed the
 * router enforces.
 *
 * A subscriber who is not in service is switched off on the router rather
 * than written — the same rule the FreeRADIUS path follows, for the same
 * reason: a provisioning job that runs after a suspension must not
 * quietly hand the access back.
 */
async function syncSubscriptionToRouter(
  tenantId: string,
  subscriptionId: string,
  target: Extract<ProvisioningTarget, { kind: "router" }>,
): Promise<RadiusSyncResult> {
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

  const username = subscription.radiusUsername;
  const kind =
    subscription.accessType === "hotspot" ? "hotspot" : "pppoe";

  const client = new RouterOsClient({
    host: target.host,
    username: target.username,
    password: target.password,
    timeoutMs: 10_000,
  });

  try {
    await client.login();

    const inService =
      subscription.status === "active" || subscription.status === "grace";

    if (!inService) {
      const result = await setAccountEnabled(client, username, kind, false);
      return {
        ok: result.ok,
        username,
        reason: result.ok ? null : result.reason,
      };
    }

    const password = readCredential(
      tenantId,
      "radius_password",
      subscription.radiusPassword,
    );

    if (!password) {
      return {
        ok: false,
        username,
        reason:
          `Subscriber ${username} has no password set. Set one before ` +
          "provisioning.",
      };
    }

    const rateLimit = toMikrotikRateLimit(
      subscription.plan.downloadKbps,
      subscription.plan.uploadKbps,
    );

    const profileResult = await writeProfile(client, {
      name: profileNameFor(subscription.plan),
      downloadKbps: subscription.plan.downloadKbps,
      uploadKbps: subscription.plan.uploadKbps,
      sessionTimeoutMinutes: Math.round(
        subscription.plan.sessionTimeoutSeconds / 60,
      ),
      sharedUsers: subscription.plan.maxDevices,
      hotspot: kind === "hotspot",
      pppoe: kind === "pppoe",
    });
    if (!profileResult.ok) {
      return {
        ok: false,
        username,
        reason: profileResult.reason ?? "The plan profile could not be applied.",
      };
    }

    const result = await writeAccount(client, {
      username,
      password,
      kind,
      profile: profileNameFor(subscription.plan),
      rateLimit: `${rateLimit}`,
      enabled: true,
      limitUptimeSeconds:
        kind === "hotspot" ? subscription.plan.onlineTimeLimitSeconds : undefined,
      limitBytesTotal:
        kind === "hotspot" ? subscription.plan.hotspotDataLimitBytes : undefined,
    });

    if (result.ok) {
      await withTenant(tenantId, (tx) =>
        tx.subscription.updateMany({
          where: { id: subscriptionId, tenantId, nasDeviceId: null },
          data: { nasDeviceId: target.routerId },
        }),
      );
    }

    return {
      ok: result.ok,
      username,
      reason: result.ok ? null : result.reason,
    };
  } catch (error) {
    return {
      ok: false,
      username,
      reason:
        error instanceof Error
          ? `The router could not be reached: ${error.message}`
          : "The router could not be reached.",
    };
  } finally {
    client.close();
  }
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
  routerId?: string | null,
): Promise<RadiusSyncResult> {
  const subscription = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      select: {
        radiusUsername: true,
        accessType: true,
        nasDeviceId: true,
        plan: { select: { onlineTimeLimitSeconds: true } },
      },
    }),
  );

  if (!subscription) {
    return {
      ok: false,
      username: null,
      reason: `Subscription ${subscriptionId} was not found for this operator.`,
    };
  }

  const preferRouter =
    subscription.accessType === "hotspot" &&
    (subscription.plan.onlineTimeLimitSeconds > 0 ||
      Boolean(subscription.nasDeviceId));
  const target = await resolveProvisioningTarget(
    tenantId,
    routerId ?? subscription.nasDeviceId,
    preferRouter,
  );

  if (target.kind === "none") {
    return { ok: false, username: null, reason: target.reason };
  }

  if (target.kind === "router") {
    const kind =
      subscription.accessType === "hotspot" ? "hotspot" : "pppoe";
    const selectedRouterId =
      routerId ?? subscription.nasDeviceId ?? target.routerId;
    const routers = [
      { id: selectedRouterId, name: target.routerName },
    ];
    const failures: string[] = [];

    for (const row of routers) {
      const resolved = await resolveRouter(tenantId, row.id);
      if (!resolved.ok) {
        failures.push(`${row.name}: ${resolved.error}`);
        continue;
      }

      const client = new RouterOsClient({
        host: resolved.router.host,
        username: resolved.router.username,
        password: resolved.router.password,
        timeoutMs: 10_000,
      });
      try {
        await client.login();
        const result = await setAccountEnabled(
          client,
          subscription.radiusUsername,
          kind,
          false,
        );
        if (!result.ok) {
          failures.push(`${row.name}: ${result.reason ?? "the account could not be disabled"}`);
        }
      } catch (error) {
        failures.push(
          `${row.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        client.close();
      }
    }

    return {
      ok: failures.length === 0,
      username: subscription.radiusUsername,
      reason: failures.length ? failures.join("; ") : null,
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
