/**
 * Writing access accounts.
 *
 * Every write to an access account goes through this file, and every write
 * goes through the platform's own paths: the same encryption the subscriber
 * route uses, the same projection into FreeRADIUS, the same RouterOS
 * client the network page uses. A second set of paths would be a second
 * opinion about how a subscriber's access works, and the two would drift.
 *
 * THE PASSWORD IS WRITE-ONLY, WITH ONE DELIBERATE EXCEPTION
 *
 * The rule in lib/credentials.ts is that a credential goes in, it is
 * encrypted, and it never comes back out through an endpoint. A password
 * is returned exactly once — in the response to the act that set it — so
 * the operator can hand it to the subscriber. There is no endpoint that
 * will fetch it later.
 *
 * The one exception is `revealAccessPassword`, and it is deliberate: a
 * customer who has lost their password phones, and the person who takes
 * the call has to be able to read it back to them. That is why it is
 * restricted to the two roles that manage subscribers, why it is written
 * to the audit log, and why the value is returned in the response to the
 * request and nowhere else.
 */

import { withTenant } from "@/lib/db";
import { encryptCredential, readCredential } from "@/lib/credentials";
import { generateRadiusPassword } from "@/lib/radius/password";
import { resolveRouter } from "@/lib/network/router-target";
import { reconcileAccessAccountThroughConnector } from "@/lib/network/connector/access-account";
import { profileNameFor } from "@/lib/network/mikrotik-profiles";
import { supportsPackageAccess } from "@/lib/plans/availability";
import { RouterOsClient } from "@/lib/network/routeros";
import { writeAccount } from "@/lib/radius/router-writer";
import { suspendSubscriptionInRadius } from "@/lib/radius/sync";
import { resolveSubscriptionProvisioningTarget } from "@/lib/radius/target";
import { audit, type AuditContext } from "@/lib/audit";
import { getJobHandler } from "@/lib/worker/registry";
import { normaliseAccessUsername } from "@/lib/access-accounts";
import type { StaffSession } from "@/lib/auth";

// Importing the handler module registers its handlers. The dispatcher
// never switches on the job kind; it looks the handler up in the registry.
import "@/lib/worker/handlers/billing";

/** How long the platform waits for a router before giving up on it. */
const ROUTER_TIMEOUT_MS = 5000;

export interface AccountWriteResult {
  ok: boolean;
  /** A sentence for the operator. */
  detail: string;
  /** The password, returned once, when it was set or reset. */
  password?: string;
  /** What happened on each router that was touched. */
  routers: string[];
}

export interface AccountActor {
  session: StaffSession;
  audit: AuditContext;
}

/**
 * The subscription an account belongs to, with everything the writes need.
 */
async function loadSubject(
  tenantId: string,
  subscriptionId: string,
): Promise<{
  id: string;
  username: string;
  accessType: string;
  hasPassword: boolean;
  planName: string;
  downloadKbps: number;
  uploadKbps: number;
  customerName: string;
  accountNumber: string;
  status: string;
  profile: string;
  authAuthority: "automatic" | "freeradius" | "router_local";
  siteId: string | null;
  nasDeviceId: string | null;
  onlineTimeLimitSeconds: number;
  supportsHotspot: boolean;
  supportsPppoe: boolean;
} | null> {
  return withTenant(tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: {
        customer: { select: { fullName: true, accountNumber: true } },
        plan: {
          select: {
            name: true,
            downloadKbps: true,
            uploadKbps: true,
            radiusGroup: true,
            slug: true,
            onlineTimeLimitSeconds: true,
            supportsHotspot: true,
            supportsPppoe: true,
          },
        },
      },
    });

    if (!subscription) return null;

    return {
      id: subscription.id,
      username: subscription.radiusUsername,
      accessType: subscription.accessType,
      hasPassword: Boolean(subscription.radiusPassword),
      planName: subscription.plan.name,
      downloadKbps: subscription.plan.downloadKbps,
      uploadKbps: subscription.plan.uploadKbps,
      customerName: subscription.customer?.fullName ?? "Unassigned",
      accountNumber: subscription.customer?.accountNumber ?? "—",
      status: subscription.status,
      profile: profileNameFor(subscription.plan),
      authAuthority: subscription.authAuthority as "automatic" | "freeradius" | "router_local",
      siteId: subscription.siteId,
      nasDeviceId: subscription.nasDeviceId,
      onlineTimeLimitSeconds: subscription.plan.onlineTimeLimitSeconds,
      supportsHotspot: subscription.plan.supportsHotspot,
      supportsPppoe: subscription.plan.supportsPppoe,
    };
  });
}

/**
 * Run the platform's own provisioning for an account.
 *
 * This is the worker handler that a normal subscriber goes through when
 * the platform pushes them to the network, run inline because the operator
 * is standing in front of the screen waiting for it. It projects the
 * plan's attributes into the platform's record and writes the subscriber
 * into FreeRADIUS, in that order, and it says what it managed to do.
 */
export async function provisionAccessAccount(
  tenantId: string,
  subscriptionId: string,
  routerId?: string | null,
): Promise<{ ok: boolean; detail: string }> {
  const handler = getJobHandler("provision_subscription");

  if (!handler) {
    return {
      ok: false,
      detail: "The platform has no provisioning handler loaded.",
    };
  }

  const result = await handler({
    jobId: `inline:${subscriptionId}`,
    kind: "provision_subscription",
    tenantId,
    payload: { subscriptionId, ...(routerId ? { routerId } : {}) },
    attempts: 1,
  });

  // The handler projects the attributes but does not move the state, and
  // the state is what the provisioning screen reads. So it is moved here,
  // to say honestly whether the account is now working.
  await withTenant(tenantId, (tx) =>
    tx.radiusProvision.updateMany({
      where: { subscriptionId, tenantId },
      data: {
        state: result.ok ? "applied" : "failed",
        appliedAt: result.ok ? new Date() : null,
        lastError: result.ok ? null : (result.detail ?? "provisioning failed"),
        attempts: { increment: 1 },
      },
    }),
  );

  return { ok: result.ok, detail: result.detail ?? "" };
}

/**
 * Change what is on the routers.
 *
 * The platform's FreeRADIUS row is the control: a router wired to RADIUS
 * asks the RADIUS server whether the subscriber may connect, and there is
 * no password to check if the row is gone. But a router that authenticates
 * locally keeps its own copy of the secret, and that copy has to be
 * switched off as well or the subscriber carries on connecting.
 *
 * Every router is reported separately, whether it worked or not. A router
 * that could not be reached is a fact the operator needs; it is not a
 * reason to pretend the rest did not happen either.
 */
async function applyToRouters(params: {
  tenantId: string;
  subscriptionId: string;
  /** The exact routers to touch. Empty means no RouterOS write. */
  routerIds: string[];
  username: string;
  accessType: string;
  /** The password, when there is one to write. */
  password: string | null;
  mode: "create" | "disable" | "enable" | "remove";
  profile: string;
  enabled?: boolean;
}): Promise<string[]> {
  const notes: string[] = [];

  const routerIds = params.routerIds;

  for (const routerId of routerIds) {
    const connectorState =
      params.mode === "remove"
        ? "absent"
        : params.mode === "disable" || (params.mode === "create" && params.enabled === false)
          ? "disabled"
          : "present";
    const viaConnector = await reconcileAccessAccountThroughConnector({
      tenantId: params.tenantId,
      subscriptionId: params.subscriptionId,
      nasDeviceId: routerId,
      accessType: params.accessType === "hotspot" ? "hotspot" : "pppoe",
      account: { username: params.username, state: connectorState },
    });
    if (viaConnector.status !== "unmanaged") {
      notes.push(
        viaConnector.status === "applied"
          ? `${routerId}: the account change was confirmed by the site connector`
          : `${routerId}: ${viaConnector.detail}`,
      );
      continue;
    }
    const resolved = await resolveRouter(params.tenantId, routerId);
    if (!resolved.ok) {
      notes.push(`${routerId}: ${resolved.error}`);
      continue;
    }

    const client = new RouterOsClient({
      host: resolved.router.host,
      port: resolved.router.apiPort,
      username: resolved.router.username,
      password: resolved.router.password,
      timeoutMs: ROUTER_TIMEOUT_MS,
    });

    try {
      await client.login();
      const isHotspot = params.accessType === "hotspot";
      const path = isHotspot ? "/ip/hotspot/user" : "/ppp/secret";

      if (params.mode === "create") {
        const result = await writeAccount(client, {
          username: params.username,
          password: params.password,
          kind: isHotspot ? "hotspot" : "pppoe",
          profile: params.profile,
          rateLimit: null,
          enabled: params.enabled,
        });
        notes.push(
          `${resolved.router.name}: ${result.ok ? result.detail : result.reason ?? "the account could not be written"}`,
        );
        continue;
      }

      const rows = await client.command([`${path}/print`]);
      const row = rows.find((r) => r["name"] === params.username);

      if (!row?.[".id"]) {
        notes.push(`${resolved.router.name}: it has no account named ${params.username}`);
        continue;
      }

      if (params.mode === "remove") {
        await client.command([`${path}/remove`, `=.id=${row[".id"]}`]);
        notes.push(`${resolved.router.name}: the account was removed from it`);
        continue;
      }

      const words = [`${path}/set`, `=.id=${row[".id"]}`];
      if (params.mode === "disable") {
        words.push("=disabled=yes");
      } else {
        words.push("=disabled=no");
        if (params.password) words.push(`=password=${params.password}`);
      }
      await client.command(words);
      notes.push(
        `${resolved.router.name}: the account was ${
          params.mode === "disable" ? "switched off" : "switched on"
        } on it`,
      );
    } catch (err) {
      notes.push(
        `${resolved.router.name}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      client.close();
    }
  }

  return notes;
}

/**
 * Give a subscriber an access account.
 *
 * The account is the subscription's own username and password, encrypted
 * the way every other subscriber password is, and it is pushed to the
 * network by the platform's own provisioning path afterwards.
 */
export async function createAccessAccount(params: {
  tenantId: string;
  actor: AccountActor;
  subscriptionId: string;
  username: string;
  password: string;
  accessType: string;
  routerId: string | null;
}): Promise<
  | { ok: true; result: AccountWriteResult }
  | { ok: false; error: string }
> {
  const subject = await loadSubject(params.tenantId, params.subscriptionId);
  if (!subject) {
    return { ok: false, error: "That subscriber is not on your account." };
  }

  if (subject.hasPassword) {
    return {
      ok: false,
      error:
        `${subject.accountNumber} already has an access account. Reset the ` +
        "password from the list instead of creating a second one.",
    };
  }

  if (
    (params.accessType !== "hotspot" && params.accessType !== "pppoe") ||
    (params.accessType !== subject.accessType &&
      !supportsPackageAccess(subject, params.accessType))
  ) {
    return {
      ok: false,
      error: "This package does not support the selected access method.",
    };
  }

  const username = normaliseAccessUsername(params.username);

  // The username is unique per tenant, and it is the thing a subscriber
  // types, so a duplicate has to be refused before anything is written.
  const clash = await withTenant(params.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: {
        tenantId: params.tenantId,
        radiusUsername: username,
        NOT: { id: params.subscriptionId },
      },
      select: { id: true, radiusUsername: true },
    }),
  );

  if (clash) {
    return {
      ok: false,
      error:
        `That username is already in use (${clash.radiusUsername}). ` +
        "Every account has to be able to be told apart on the router.",
    };
  }

  const encrypted = encryptCredential(
    params.tenantId,
    "radius_password",
    params.password,
  );

  await withTenant(params.tenantId, async (tx) => {
    await tx.subscription.update({
      where: { id: params.subscriptionId },
      data: {
        radiusUsername: username,
        radiusPassword: encrypted,
        accessType: params.accessType,
      },
    });

    // The provisioning job is queued in the same transaction as the write,
    // so a rollback takes the job with it. It is re-used rather than
    // duplicated, because the job key is the subscriber: queueing the same
    // work twice is what the idempotency key exists to prevent.
    await tx.jobQueue.upsert({
      where: { idempotencyKey: `provision:${params.subscriptionId}` },
      create: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: {
          subscriptionId: params.subscriptionId,
          ...(params.routerId ? { routerId: params.routerId } : {}),
        },
        idempotencyKey: `provision:${params.subscriptionId}`,
        tenantId: params.tenantId,
      },
      update: {
        payload: {
          subscriptionId: params.subscriptionId,
          ...(params.routerId ? { routerId: params.routerId } : {}),
        },
        status: "pending",
        runAt: new Date(),
        attempts: 0,
        lastError: null,
      },
    });
  });

  await audit(
    params.actor.audit,
    "subscription.password_set",
    "subscription",
    params.subscriptionId,
    {
      after: {
        username,
        accessType: params.accessType,
        generated: params.password.length === 0,
      },
    },
  );

  const provision = await provisionAccessAccount(
    params.tenantId,
    params.subscriptionId,
    params.routerId,
  );

  // The provisioning handler already wrote to the resolved authority
  // and selected NAS. A second direct RouterOS write here could bypass an
  // explicit FreeRADIUS choice or duplicate a local account on every router.
  return {
    ok: true,
    result: {
      ok: provision.ok,
      detail: provision.detail,
      password: params.password,
      routers: [],
    },
  };
}

/**
 * Set a new password on an account.
 *
 * The new password is returned once, here, so the operator can pass it on
 * to the subscriber. It is not stored in the clear anywhere, and there is
 * no way to ask for it again except through the reveal action.
 */
export async function resetAccessPassword(params: {
  tenantId: string;
  actor: AccountActor;
  subscriptionId: string;
  /** Empty means the platform generates one. */
  password: string;
  routerId: string | null;
}): Promise<
  | { ok: true; result: AccountWriteResult }
  | { ok: false; error: string }
> {
  const subject = await loadSubject(params.tenantId, params.subscriptionId);
  if (!subject) {
    return { ok: false, error: "That account is not on your account." };
  }

  const password =
    params.password.length > 0 ? params.password : generateRadiusPassword();

  const encrypted = encryptCredential(
    params.tenantId,
    "radius_password",
    password,
  );

  await withTenant(params.tenantId, async (tx) => {
    await tx.subscription.update({
      where: { id: params.subscriptionId },
      data: { radiusPassword: encrypted },
    });

    await tx.jobQueue.upsert({
      where: { idempotencyKey: `provision:${params.subscriptionId}` },
      create: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: {
          subscriptionId: params.subscriptionId,
          ...(params.routerId ? { routerId: params.routerId } : {}),
        },
        idempotencyKey: `provision:${params.subscriptionId}`,
        tenantId: params.tenantId,
      },
      update: {
        payload: {
          subscriptionId: params.subscriptionId,
          ...(params.routerId ? { routerId: params.routerId } : {}),
        },
        status: "pending",
        runAt: new Date(),
        attempts: 0,
        lastError: null,
      },
    });
  });

  await audit(
    params.actor.audit,
    "subscription.password_reset",
    "subscription",
    params.subscriptionId,
    { after: { username: subject.username } },
  );

  const provision = await provisionAccessAccount(
    params.tenantId,
    params.subscriptionId,
    params.routerId,
  );

  // Provisioning has already applied the password through the resolved
  // authority. Do not write a second local copy outside that policy.
  return {
    ok: true,
    result: { ok: provision.ok, detail: provision.detail, password, routers: [] },
  };
}

/**
 * Switch an account off without touching the subscription.
 *
 * The subscriber keeps their plan and their bill; what they lose is the
 * ability to connect. That distinction matters: a platform that suspended
 * the subscription to switch off an account would silently stop billing a
 * customer, and an operator would have to remember to put it back.
 *
 * The projection is cleared, which is how the platform records that there
 * is nothing to send to the router, and the subscriber is removed from
 * FreeRADIUS, which is what actually stops them logging in.
 */
export async function disableAccessAccount(params: {
  tenantId: string;
  actor: AccountActor;
  subscriptionId: string;
}): Promise<AccountWriteResult> {
  const subject = await loadSubject(params.tenantId, params.subscriptionId);
  if (!subject) {
    return { ok: false, detail: "That account is not on your account.", routers: [] };
  }

  await withTenant(params.tenantId, (tx) =>
    tx.radiusProvision.updateMany({
      where: { subscriptionId: params.subscriptionId, tenantId: params.tenantId },
      data: { attributes: [], appliedAt: null },
    }),
  );

  const suspend = await suspendSubscriptionInRadius(
    params.tenantId,
    params.subscriptionId,
  );

  const routers: string[] = [];

  await audit(
    params.actor.audit,
    "subscription.access_disabled",
    "subscription",
    params.subscriptionId,
    { after: { username: subject.username } },
  );

  return {
    ok: true,
    detail: suspend.ok
      ? "The account was switched off and the subscriber was removed from FreeRADIUS."
      : `The account was switched off in the platform, but it could not be removed from FreeRADIUS: ${suspend.reason}`,
    routers,
  };
}

/**
 * Switch an account back on.
 *
 * The projection is made again and the subscriber is written back into
 * FreeRADIUS. A subscription that is not in service — suspended for
 * non-payment, say — is not written back, because the platform does not
 * give access to a subscriber it has suspended. The operator is told.
 */
export async function enableAccessAccount(params: {
  tenantId: string;
  actor: AccountActor;
  subscriptionId: string;
}): Promise<AccountWriteResult> {
  const subject = await loadSubject(params.tenantId, params.subscriptionId);
  if (!subject) {
    return { ok: false, detail: "That account is not on your account.", routers: [] };
  }

  if (subject.status !== "active" && subject.status !== "grace") {
    return {
      ok: false,
      detail: "This subscription is not in service. Reinstate it before enabling network access.",
      routers: [],
    };
  }

  const provision = await provisionAccessAccount(
    params.tenantId,
    params.subscriptionId,
  );

  const routers: string[] = [];

  await audit(
    params.actor.audit,
    "subscription.access_enabled",
    "subscription",
    params.subscriptionId,
    { after: { username: subject.username } },
  );

  return {
    ok: provision.ok,
    detail: provision.detail,
    routers,
  };
}

/**
 * Force the account back onto the network.
 *
 * The same provisioning the platform does on its own, run again on demand:
 * the attributes are projected, the subscriber is written into FreeRADIUS,
 * and the router's copy of the account is switched back on.
 */
export async function reprovisionAccessAccount(params: {
  tenantId: string;
  actor: AccountActor;
  subscriptionId: string;
}): Promise<AccountWriteResult> {
  const subject = await loadSubject(params.tenantId, params.subscriptionId);
  if (!subject) {
    return { ok: false, detail: "That account is not on your account.", routers: [] };
  }

  const provision = await provisionAccessAccount(
    params.tenantId,
    params.subscriptionId,
  );

  const routers: string[] = [];

  await audit(
    params.actor.audit,
    "subscription.reprovisioned",
    "subscription",
    params.subscriptionId,
    { after: { username: subject.username } },
  );

  return { ok: provision.ok, detail: provision.detail, routers };
}

/**
 * Remove an account.
 *
 * The credentials go; the subscriber, the plan and the billing stay. The
 * account is a thing the platform gave a customer to dial in with, and
 * deleting the customer is a different decision that belongs to the
 * subscriber screen.
 */
export async function deleteAccessAccount(params: {
  tenantId: string;
  actor: AccountActor;
  subscriptionId: string;
}): Promise<AccountWriteResult> {
  const subject = await loadSubject(params.tenantId, params.subscriptionId);
  if (!subject) {
    return { ok: false, detail: "That account is not on your account.", routers: [] };
  }

  await withTenant(params.tenantId, async (tx) => {
    await tx.subscription.update({
      where: { id: params.subscriptionId },
      data: { radiusPassword: null },
    });

    await tx.radiusProvision.updateMany({
      where: { subscriptionId: params.subscriptionId, tenantId: params.tenantId },
      data: { attributes: [], appliedAt: null },
    });
  });

  const access = await resolveSubscriptionProvisioningTarget(params.tenantId, {
    accessType: subject.accessType === "hotspot" ? "hotspot" : "pppoe",
    authAuthority: subject.authAuthority,
    siteId: subject.siteId,
    nasDeviceId: subject.nasDeviceId,
    onlineTimeLimitSeconds: subject.onlineTimeLimitSeconds,
  });
  const target = access.target;
  // Delete is a cleanup operation: remove any stale local copy left on
  // routers by earlier provisioning paths, not just the currently selected NAS.
  const routerIds = (await withTenant(params.tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId: params.tenantId, isActive: true },
      select: { id: true },
    }),
  )).map((device) => device.id);
  const routers = await applyToRouters({
    tenantId: params.tenantId,
    subscriptionId: params.subscriptionId,
    routerIds,
    username: subject.username,
    accessType: subject.accessType,
    password: null,
    mode: "remove",
    profile: subject.profile,
  });
  // Always withdraw the central credential as well, even if the NAS has
  // become ambiguous or inactive. The central credential can still admit
  // the subscriber independently of the RouterOS cleanup result.
  const networkSuspension = await suspendSubscriptionInRadius(
    params.tenantId,
    params.subscriptionId,
  );

  /**
   * Where the account actually had to be removed from.
   *
   * The operator's network decides this, and it is not always a
   * FreeRADIUS database. A MikroTik that runs its own RADIUS server
   * holds the account in its own tables, so that is where it has to be
   * removed from — and saying "it could not be removed from FreeRADIUS"
   * to an operator whose FreeRADIUS does not exist is a sentence about
   * a piece of the network they do not have.
   */
  let detail: string;

  if (target.kind === "router") {
    const removed = routers.some((note) => note.includes("removed"));
    detail = removed
      ? `The account was deleted and removed from ${target.routerName}.`
      : `The account was deleted in the platform, but ${target.routerName} could not be reached: ${routers.join("; ") || "no reason given"}`;
    if (!networkSuspension.ok) detail += ` Central credential cleanup also needs attention: ${networkSuspension.reason}.`;
  } else if (target.kind === "freeradius") {
    detail = networkSuspension.ok
      ? "The account was deleted and its FreeRADIUS credential was withdrawn."
      : `The account was deleted in the platform, but network cleanup is incomplete: ${networkSuspension.reason}`;
  } else {
    detail = networkSuspension.ok
      ? `The account was deleted in the platform and central credentials were withdrawn. Router cleanup is unresolved: ${target.reason}`
      : `The account was deleted in the platform, but network cleanup is incomplete: ${networkSuspension.reason}; ${target.reason}`;
  }

  await audit(
    params.actor.audit,
    "subscription.access_deleted",
    "subscription",
    params.subscriptionId,
    { after: { username: subject.username } },
  );

  return {
    ok: true,
    detail,
    routers,
  };
}

/**
 * Read the stored password back.
 *
 * This is the one action that hands a secret back, and it is why it is
 * audited and why it is limited to the roles that manage subscribers. The
 * value is returned in the response to this request and is not written
 * anywhere.
 */
export async function revealAccessPassword(params: {
  tenantId: string;
  actor: AccountActor;
  subscriptionId: string;
}): Promise<
  | { ok: true; password: string; username: string }
  | { ok: false; error: string }
> {
  const stored = await withTenant(params.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: params.subscriptionId, tenantId: params.tenantId },
      select: { radiusUsername: true, radiusPassword: true },
    }),
  );

  if (!stored) {
    return { ok: false, error: "That account is not on your account." };
  }

  if (!stored.radiusPassword) {
    return {
      ok: false,
      error:
        "There is no password on this account yet. Set one and it can be " +
        "read back.",
    };
  }

  let password: string | null = null;
  try {
    password = readCredential(
      params.tenantId,
      "radius_password",
      stored.radiusPassword,
    );
  } catch {
    password = null;
  }

  if (!password) {
    return {
      ok: false,
      error:
        "The stored password could not be read. It was probably written " +
        "with a different encryption key.",
    };
  }

  await audit(
    params.actor.audit,
    "subscription.password_revealed",
    "subscription",
    params.subscriptionId,
    { after: { username: stored.radiusUsername } },
  );

  return { ok: true, password, username: stored.radiusUsername };
}
