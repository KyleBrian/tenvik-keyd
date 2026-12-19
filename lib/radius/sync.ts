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
import { resolveRadiusTarget as resolveRadiusTargetFromDatabase } from "@/lib/radius/database";
import { projectSubscriptionPlanToAttributes, radiusGroupFor, type RadiusAttribute } from "@/lib/radius/provisioner";
import {
  radiusUsernameFor,
  tenantPrefix,
} from "@/lib/radius/username";
import {
  PostgresRadiusSubscriberWriter,
} from "@/lib/radius/radcheck";
import {
  resolveSubscriptionProvisioningTarget,
  type ProvisioningTarget,
} from "@/lib/radius/target";
import { removeAccount, setAccountEnabled, writeAccount } from "@/lib/radius/router-writer";
import { RouterOsClient } from "@/lib/network/routeros";
import { resolveRouter } from "@/lib/network/router-target";
import { profileNameFor, writeProfile } from "@/lib/network/mikrotik-profiles";
import { reconcileAccessAccountThroughConnector } from "@/lib/network/connector/access-account";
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

/**
 * Remove a stale local RouterOS account before a subscriber is moved to
 * central FreeRADIUS. RouterOS checks local users before RADIUS; leaving a
 * local record behind would silently shadow the newly selected authority.
 */
async function removeLocalRouterAccount(
  tenantId: string,
  subscriptionId: string,
  nasDeviceId: string | null,
  username: string,
  accessType: string,
): Promise<{ ok: boolean; reason: string | null }> {
  if (!nasDeviceId) {
    return { ok: false, reason: "The central-RADIUS subscriber has no assigned NAS for local-account cleanup." };
  }

  // The same rule as provisioning: a connector-bound router is reached
  // only through its connector, including when a local account is removed
  // as part of moving the subscriber to central RADIUS.
  const viaConnector = await reconcileAccessAccountThroughConnector({
    tenantId,
    subscriptionId,
    nasDeviceId,
    accessType: accessType === "hotspot" ? "hotspot" : "pppoe",
    account: { username, state: "absent" },
  });
  if (viaConnector.status !== "unmanaged") {
    return {
      ok: viaConnector.status === "applied",
      reason: viaConnector.status === "applied" ? null : viaConnector.detail,
    };
  }

  const resolved = await resolveRouter(tenantId, nasDeviceId);
  if (!resolved.ok) return { ok: false, reason: resolved.error };

  const client = new RouterOsClient({
    host: resolved.router.host,
    username: resolved.router.username,
    password: resolved.router.password,
    timeoutMs: 10_000,
  });
  try {
    await client.login();
    const result = await removeAccount(
      client,
      username,
      accessType === "hotspot" ? "hotspot" : "pppoe",
    );
    return { ok: result.ok, reason: result.ok ? null : result.reason ?? "The stale local account could not be removed." };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "The assigned NAS could not be reached to remove its local account.",
    };
  } finally {
    client.close();
  }
}

/** Remove the credential row so a local-authority account cannot fall back to RADIUS. */
async function suspendFreeRadiusCredential(
  tenantId: string,
  radiusUsername: string,
): Promise<{ ok: boolean; reason: string | null }> {
  try {
    const radius = await resolveRadiusTargetFromDatabase(tenantId);
    if (!radius.url) return { ok: true, reason: null };
    const username = radiusUsernameFor(tenantId, radiusUsername, radius.shared);
    await PostgresRadiusSubscriberWriter.forUrl(radius.url).suspendSubscriber(username);
    return { ok: true, reason: null };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "The FreeRADIUS credential could not be suspended.",
    };
  }
}

async function recordProvisioningOutcome(
  tenantId: string,
  subscriptionId: string,
  nasDeviceId: string | null,
  result: RadiusSyncResult,
  resolvedAuthAuthority: "freeradius" | "router_local" | null,
  accountingSource: "radius" | "routeros" | null,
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
    ? projectSubscriptionPlanToAttributes(
        subscription.plan,
        subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
      )
    : [];

  await withTenant(tenantId, async (tx) => {
    if (result.ok) {
      // Persist the source only after the network provisioning operation has
      // succeeded. Failed attempts must retain the last verified authority,
      // attributes, NAS and applied timestamp.
      if (nasDeviceId) {
        await tx.subscription.updateMany({
          where: { id: subscriptionId, tenantId },
          data: { nasDeviceId },
        });
      }
      await tx.radiusProvision.upsert({
        where: { subscriptionId },
        create: {
          tenantId,
          subscriptionId,
          nasDeviceId,
          attributes: attributes as unknown as Prisma.InputJsonValue,
          resolvedAuthAuthority,
          accountingSource,
          state: "applied",
          appliedAt: new Date(),
          lastError: null,
          attempts: 1,
        },
        update: {
          nasDeviceId,
          attributes: attributes as unknown as Prisma.InputJsonValue,
          resolvedAuthAuthority,
          accountingSource,
          state: "applied",
          appliedAt: new Date(),
          lastError: null,
          attempts: { increment: 1 },
        },
      });
      return;
    }

    await tx.radiusProvision.upsert({
      where: { subscriptionId },
      create: {
        tenantId,
        subscriptionId,
        nasDeviceId: null,
        attributes: [] as unknown as Prisma.InputJsonValue,
        state: "failed",
        appliedAt: null,
        lastError: result.reason,
        attempts: 1,
      },
      // Do not overwrite the last successfully applied source/profile/NAS on
      // a failed reprovision. The actual network may still be using it.
      update: {
        state: "failed",
        lastError: result.reason,
        attempts: { increment: 1 },
      },
    });
  });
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
        radiusUsername: true,
        accessType: true,
        authAuthority: true,
        siteId: true,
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

  const accessTarget = await resolveSubscriptionProvisioningTarget(tenantId, {
    accessType: policy.accessType === "hotspot" ? "hotspot" : "pppoe",
    authAuthority: policy.authAuthority as "automatic" | "freeradius" | "router_local",
    siteId: policy.siteId,
    nasDeviceId: routerId ?? policy.nasDeviceId,
    onlineTimeLimitSeconds: policy.plan.onlineTimeLimitSeconds,
  });
  const target = accessTarget.target;

  if (target.kind === "none") {
    const result = { ok: false, username: null, reason: target.reason };
    await recordProvisioningOutcome(tenantId, subscriptionId, policy.nasDeviceId, result, null, null);
    return result;
  }

  if (target.kind === "router") {
    if (policy.nasDeviceId && policy.nasDeviceId !== target.routerId) {
      const oldNasCleanup = await removeLocalRouterAccount(
        tenantId,
        subscriptionId,
        policy.nasDeviceId,
        policy.radiusUsername,
        policy.accessType,
      );
      if (!oldNasCleanup.ok) {
        const result = {
          ok: false,
          username: null,
          reason: `The previous NAS account could not be removed before moving the subscriber: ${oldNasCleanup.reason}`,
        };
        await recordProvisioningOutcome(tenantId, subscriptionId, policy.nasDeviceId, result, accessTarget.authority, accessTarget.accountingSource);
        return result;
      }
    }
    const result = await syncSubscriptionToRouter(tenantId, subscriptionId, target);
    await recordProvisioningOutcome(tenantId, subscriptionId, target.routerId, result, accessTarget.authority, accessTarget.accountingSource);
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

  const writer = PostgresRadiusSubscriberWriter.forUrl(target.url);
  const inService = subscription.status === "active" || subscription.status === "grace";

  // A suspended subscriber must lose the central credential first. We then
  // remove any local RouterOS copy so neither authority can still admit them.
  if (!inService) {
    await writer.suspendSubscriber(username);
    const cleanupNasIds = [...new Set(
      [policy.nasDeviceId, target.nasDeviceId].filter((id): id is string => Boolean(id)),
    )];
    const cleanupFailures: string[] = [];
    for (const cleanupNasId of cleanupNasIds) {
      const localCleanup = await removeLocalRouterAccount(
        tenantId,
        subscriptionId,
        cleanupNasId,
        subscription.radiusUsername,
        subscription.accessType,
      );
      if (!localCleanup.ok) cleanupFailures.push(`NAS ${cleanupNasId}: ${localCleanup.reason}`);
    }
    const result = cleanupFailures.length === 0
      ? { ok: true, username, reason: null }
      : {
          ok: false,
          username,
          reason: `FreeRADIUS was suspended, but local RouterOS cleanup failed: ${cleanupFailures.join("; ")}`,
        };
    await recordProvisioningOutcome(tenantId, subscriptionId, target.nasDeviceId, result, accessTarget.authority, accessTarget.accountingSource);
    return result;
  }

  // RouterOS checks local users before consulting RADIUS. Remove a stale
  // local account before enabling the central identity or it may shadow the
  // selected authority.
  const cleanupNasIds = [...new Set(
    [policy.nasDeviceId, target.nasDeviceId].filter((id): id is string => Boolean(id)),
  )];
  for (const cleanupNasId of cleanupNasIds) {
    const localCleanup = await removeLocalRouterAccount(
      tenantId,
      subscriptionId,
      cleanupNasId,
      subscription.radiusUsername,
      subscription.accessType,
    );
    if (!localCleanup.ok) {
      const result = {
        ok: false,
        username,
        reason: `The selected authority is FreeRADIUS, but local RouterOS account cleanup failed on NAS ${cleanupNasId}: ${localCleanup.reason}`,
      };
      await recordProvisioningOutcome(tenantId, subscriptionId, target.nasDeviceId, result, accessTarget.authority, accessTarget.accountingSource);
      return result;
    }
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
    await recordProvisioningOutcome(tenantId, subscriptionId, target.nasDeviceId, result, accessTarget.authority, accessTarget.accountingSource);
    return result;
  }

  const attributes: RadiusAttribute[] = projectSubscriptionPlanToAttributes(
    subscription.plan,
    subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
  );

  const groupName = scopedGroupName(
    tenantId,
    radiusGroupFor(subscription.plan.radiusGroup, subscription.isTrial),
    target.shared,
  );

  await writer.writeSubscriber({
    username,
    password,
    groupName,
    attributes,
  });

  const result = { ok: true, username, reason: null };
  await recordProvisioningOutcome(tenantId, subscriptionId, target.nasDeviceId, result, accessTarget.authority, accessTarget.accountingSource);
  return result;
}

/**
 * Write a subscription onto a connector-bound MikroTik.
 *
 * Returns null when the router has no management connector, so the caller
 * keeps the direct path for routers the platform can reach itself.
 */
async function syncSubscriptionThroughConnector(params: {
  tenantId: string;
  subscriptionId: string;
  subscription: {
    radiusUsername: string;
    radiusPassword: string | null;
    accessType: string;
    status: string;
    plan: {
      name: string;
      downloadKbps: number;
      uploadKbps: number;
      radiusGroup: string | null;
      slug: string | null;
      sessionTimeoutSeconds: number;
      maxDevices: number;
    };
  };
  target: Extract<ProvisioningTarget, { kind: "router" }>;
}): Promise<RadiusSyncResult | null> {
  const username = params.subscription.radiusUsername;
  const kind =
    params.subscription.accessType === "hotspot" ? "hotspot" : "pppoe";
  const inService =
    params.subscription.status === "active" ||
    params.subscription.status === "grace";

  // The connector needs the subscriber's password to create a usable
  // login. It is never stored on the operation: only the subscription
  // reference is persisted, and the poll endpoint decrypts this value in
  // memory at claim time.
  const password = readCredential(
    params.tenantId,
    "radius_password",
    params.subscription.radiusPassword,
  );
  if (inService && !password) {
    return {
      ok: false,
      username,
      reason:
        `Subscriber ${username} has no password set. Set one before ` +
        "provisioning.",
    };
  }

  const outcome = await reconcileAccessAccountThroughConnector({
    tenantId: params.tenantId,
    subscriptionId: params.subscriptionId,
    nasDeviceId: params.target.routerId,
    accessType: kind,
    profile: {
      name: profileNameFor(params.subscription.plan),
      rateLimit: toMikrotikRateLimit(
        params.subscription.plan.downloadKbps,
        params.subscription.plan.uploadKbps,
      ),
      sessionTimeoutSeconds: Math.max(
        0,
        Math.min(86_400, Math.round(params.subscription.plan.sessionTimeoutSeconds)),
      ),
      sharedUsers: Math.max(1, Math.min(64, Math.floor(params.subscription.plan.maxDevices))),
    },
    account: { username, state: inService ? "present" : "disabled" },
  });

  if (outcome.status === "unmanaged") return null;

  if (outcome.status === "applied") {
    await withTenant(params.tenantId, (tx) =>
      tx.subscription.updateMany({
        where: { id: params.subscriptionId, tenantId: params.tenantId },
        data: { nasDeviceId: params.target.routerId },
      }),
    );
    return { ok: true, username, reason: null };
  }

  return { ok: false, username, reason: outcome.detail };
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

  // A brand-new local-auth subscriber has no central credential to
  // withdraw. Only require FreeRADIUS when the last successfully applied
  // authority was central RADIUS; this preserves safe authority migration
  // without making local provisioning depend on unused RADIUS settings.
  const previousProvision = await withTenant(tenantId, (tx) =>
    tx.radiusProvision.findUnique({
      where: { subscriptionId },
      select: { resolvedAuthAuthority: true },
    }),
  );
  if (previousProvision?.resolvedAuthAuthority === "freeradius") {
    const radiusCleanup = await suspendFreeRadiusCredential(tenantId, username);
    if (!radiusCleanup.ok) {
      return {
        ok: false,
        username,
        reason: `The previous FreeRADIUS credential could not be suspended before switching to local RouterOS: ${radiusCleanup.reason}`,
      };
    }
  }

  // A router with a site connector is written through that connector. The
  // platform cannot reach a private LAN address, and falling back to a
  // direct socket here is exactly the failure this path exists to prevent.
  const viaConnector = await syncSubscriptionThroughConnector({
    tenantId,
    subscriptionId,
    subscription,
    target,
  });
  if (viaConnector) return viaConnector;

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
      // Sales capabilities never revoke an existing subscriber's access.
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
          where: { id: subscriptionId, tenantId },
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
        authAuthority: true,
        siteId: true,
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

  const radiusCleanup = await suspendFreeRadiusCredential(
    tenantId,
    subscription.radiusUsername,
  );
  const failures: string[] = radiusCleanup.ok
    ? []
    : [`FreeRADIUS: ${radiusCleanup.reason ?? "the credential could not be suspended"}`];

  const accessTarget = await resolveSubscriptionProvisioningTarget(tenantId, {
    accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
    authAuthority: subscription.authAuthority as "automatic" | "freeradius" | "router_local",
    siteId: subscription.siteId,
    nasDeviceId: routerId ?? subscription.nasDeviceId,
    onlineTimeLimitSeconds: subscription.plan.onlineTimeLimitSeconds,
  });
  const target = accessTarget.target;

  if (target.kind === "none") {
    return {
      ok: false,
      username: subscription.radiusUsername,
      reason: [target.reason, ...failures].filter(Boolean).join("; "),
    };
  }

  if (target.kind === "router") {
    const kind =
      subscription.accessType === "hotspot" ? "hotspot" : "pppoe";
    const routerIds = [...new Set(
      [subscription.nasDeviceId, routerId, target.routerId].filter((id): id is string => Boolean(id)),
    )];
    const routers = routerIds.map((id) => ({ id, name: id }));


    for (const row of routers) {
      const viaConnector = await reconcileAccessAccountThroughConnector({
        tenantId,
        subscriptionId,
        nasDeviceId: row.id,
        accessType: kind,
        account: { username: subscription.radiusUsername, state: "disabled" },
      });
      if (viaConnector.status !== "unmanaged") {
        if (viaConnector.status !== "applied") {
          failures.push(`${row.name}: ${viaConnector.detail}`);
        }
        continue;
      }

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

  const cleanupNasIds = [...new Set(
    [subscription.nasDeviceId, target.nasDeviceId].filter((id): id is string => Boolean(id)),
  )];
  for (const cleanupNasId of cleanupNasIds) {
    const localCleanup = await removeLocalRouterAccount(
      tenantId,
      subscriptionId,
      cleanupNasId,
      subscription.radiusUsername,
      subscription.accessType,
    );
    if (!localCleanup.ok) {
      failures.push(`NAS ${cleanupNasId}: ${localCleanup.reason ?? "the local account could not be removed"}`);
    }
  }
  return {
    ok: failures.length === 0,
    username,
    reason: failures.length ? failures.join("; ") : null,
  };
}
