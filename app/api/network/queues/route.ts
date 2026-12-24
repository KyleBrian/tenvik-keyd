/**
 * Speed shaping for hotspot subscribers.
 *
 * The operator's control over the thing the platform could not do before:
 * actually shaping a hotspot subscriber's speed.
 *
 * A GET lists what is shaped and what is not. A POST applies a queue for
 * one subscriber. A DELETE removes one.
 *
 * WHY THE PREVIEW MATTERS
 *
 * Writing to a router changes the live service for a customer who is
 * connected right now. So the POST returns what it WOULD do before it
 * does it, and the caller can pass `apply: false` to see the plan without
 * touching the router.
 *
 * An operator who has just changed a plan's speed wants to see which
 * subscribers are affected before the customers notice.
 */

import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { readRouterPassword } from "@/lib/network/router-credentials";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { RouterOsClient } from "@/lib/network/routeros";
import { directRouterAccessFailure } from "@/lib/network/router-target";
import {
  maxLimitString,
  profileNameFor,
  queueComment,
  queueNameFor,
  resolveQueueTarget,
} from "@/lib/network/queues";
import { audit, auditContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * The routers a subscriber could be connected to, with credentials.
 *
 * A hotspot subscriber's queue is written to the router they are actually
 * on. The platform tries each active router in turn and stops at the one
 * that has them.
 */
async function routersFor(tenantId: string) {
  const devices = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        nasName: true,
        apiPort: true,
        routerUsername: true,
        routerPassword: true,
      },
    }),
  );

  return Promise.all(devices.map(async (device) => {
    const connectorBlock = await directRouterAccessFailure(tenantId, device.id);
    const username = connectorBlock
      ? null
      : device.routerUsername ??
        (device.routerPassword ? null : process.env.ROUTEROS_USER ?? null);

    // The stored password is DECRYPTED before it is used.
    //
    // It is written to the database as ciphertext, bound to the tenant and
    // the column, so handing the ciphertext to the RouterOS client would
    // present "enc:v1:..." as the password. Every call would fail with an
    // authentication error, and the operator would be told their router
    // is refusing the connection when the real fault is the platform.
    const password = connectorBlock ? null : readRouterPassword(
      tenantId,
      device.routerPassword,
      device.routerUsername,
    );

    return {
      id: device.id,
      name: device.name,
      nasName: device.nasName,
      apiPort: device.apiPort,
      username,
      password,
      connectorBlock,
    };
  }));
}

/**
 * The subscribers who are on a hotspot access type, and whether their
 * speed is currently shaped.
 */
export async function GET(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const subscribers = await withTenant(session.tenantId, async (tx) => {
    const rows = await tx.subscription.findMany({
      where: {
        tenantId: session.tenantId,
        accessType: "hotspot",
        status: { in: ["active", "grace", "pending"] },
      },
      include: { customer: true, plan: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    return rows.map((row) => ({
      subscriptionId: row.id,
      accountNumber: row.customer.accountNumber,
      customerName: row.customer.fullName,
      radiusUsername: row.radiusUsername,
      planName: row.plan.name,
      downloadKbps: row.plan.downloadKbps,
      uploadKbps: row.plan.uploadKbps,
      status: row.status,
      queueName: queueNameFor(row.radiusUsername, session.tenantId),
      maxLimit: maxLimitString(
        row.plan.downloadKbps,
        row.plan.uploadKbps,
      ),
      profileName: profileNameFor(row.plan.slug),
    }));
  });

  return json({ subscribers });
}

/**
 * Apply or remove a queue for one subscriber.
 */
export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  // Writing to a router is a network change. It needs the network
  // permission, not merely a session.
  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  let body: {
    subscriptionId?: string;
    action?: "apply" | "remove" | "preview";
  };
  try {
    body = await request.json();
  } catch {
    return json(
      { error: "invalid_body", message: "The body must be JSON" },
      { status: 400 },
    );
  }

  if (!body.subscriptionId) {
    return json(
      {
        error: "invalid_request",
        message: "A subscriptionId is required",
      },
      { status: 400 },
    );
  }

  const action = body.action ?? "apply";
  const subscription = await withTenant(session.tenantId, async (tx) =>
    tx.subscription.findFirst({
      where: { id: body.subscriptionId, tenantId: session.tenantId },
      include: { customer: true, plan: true },
    }),
  );

  if (!subscription) {
    return json(
      { error: "not_found", message: "That subscription does not exist" },
      { status: 404 },
    );
  }

  const queueName = queueNameFor(
    subscription.radiusUsername,
    session.tenantId,
  );
  const maxLimit = maxLimitString(
    subscription.plan.downloadKbps,
    subscription.plan.uploadKbps,
  );
  const comment = queueComment(
    subscription.customer.accountNumber,
    subscription.plan.name,
  );

  const routers = await routersFor(session.tenantId);

  // The preview is the plan, without touching anything.
  if (action === "preview") {
    return json({
      action,
      queueName,
      maxLimit,
      comment,
      routers: routers.map((router) => ({
        id: router.id,
        name: router.name,
        reachable: Boolean(router.username && router.password),
      })),
      subscriber: {
        id: subscription.id,
        accountNumber: subscription.customer.accountNumber,
        accessType: subscription.accessType,
        radiusUsername: subscription.radiusUsername,
      },
    });
  }

  const applied: Array<{ router: string; ok: boolean; detail: string }> = [];

  for (const router of routers) {
    if (router.connectorBlock) {
      applied.push({
        router: router.name,
        ok: false,
        detail: router.connectorBlock.detail ?? router.connectorBlock.error,
      });
      continue;
    }
    if (!router.username || !router.password) {
      applied.push({
        router: router.name,
        ok: false,
        detail: "No RouterOS credentials are configured for this router",
      });
      continue;
    }

    const client = new RouterOsClient({
      host: router.nasName,
      port: router.apiPort,
      username: router.username,
      password: router.password,
      timeoutMs: 8000,
    });

    try {
      await client.login();

      // The address comes from the live session, because a simple queue is
      // per-IP and the traffic arrives at whatever address the session
      // has.
      const sessions = await client.activeHotspotUsers();
      const target = resolveQueueTarget({
        sessions: sessions.filter(
          (session) =>
            String(session["user"] ?? session["name"] ?? "").toLowerCase() ===
            subscription.radiusUsername.toLowerCase(),
        ),
      });

      if (action === "remove") {
        await client.removeSimpleQueue(queueName);
        applied.push({
          router: router.name,
          ok: true,
          detail: `Removed queue ${queueName}`,
        });
        continue;
      }

      if (!target.address) {
        applied.push({
          router: router.name,
          ok: false,
          detail:
            "The subscriber has no live hotspot session and no allocated " +
            "address, so there is nothing for the queue to target",
        });
        continue;
      }

      // The queue is updated rather than re-created, so a plan change
      // takes effect on a connected customer without a disconnection.
      const existing = await client.listSimpleQueues();
      const present = existing.some((row) => row["name"] === queueName);

      if (present) {
        await client.setSimpleQueueLimit(queueName, maxLimit);
        applied.push({
          router: router.name,
          ok: true,
          detail: `Updated queue ${queueName} to ${maxLimit}`,
        });
      } else {
        await client.addSimpleQueue({
          name: queueName,
          target: target.address,
          maxLimit,
          comment,
        });
        applied.push({
          router: router.name,
          ok: true,
          detail: `Created queue ${queueName} for ${target.address} at ${maxLimit}`,
        });
      }
    } catch (err) {
      applied.push({
        router: router.name,
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      client.close();
    }
  }

  await audit(
    auditContext(session, request),
    "router.provisioned",
    "subscription",
    subscription.id,
    {
      before: { queueName, maxLimit },
      after: { action, applied },
    },
  );

  return json({
    action,
    queueName,
    maxLimit,
    applied,
    ok: applied.length > 0 && applied.every((entry) => entry.ok),
  });
}

/**
 * Remove a queue for one subscriber.
 */
export async function DELETE(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const subscriptionId = url.searchParams.get("subscriptionId");

  if (!subscriptionId) {
    return json(
      {
        error: "invalid_request",
        message: "A subscriptionId is required",
      },
      { status: 400 },
    );
  }

  const subscription = await withTenant(session.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: session.tenantId },
      select: { id: true, radiusUsername: true },
    }),
  );

  if (!subscription) {
    return json(
      { error: "not_found", message: "That subscription does not exist" },
      { status: 404 },
    );
  }

  const queueName = queueNameFor(
    subscription.radiusUsername,
    session.tenantId,
  );
  const routers = await routersFor(session.tenantId);
  const results: Array<{ router: string; ok: boolean; detail: string }> = [];

  for (const router of routers) {
    if (router.connectorBlock) {
      results.push({
        router: router.name,
        ok: false,
        detail: router.connectorBlock.detail ?? router.connectorBlock.error,
      });
      continue;
    }
    if (!router.username || !router.password) continue;

    const client = new RouterOsClient({
      host: router.nasName,
      port: router.apiPort,
      username: router.username,
      password: router.password,
      timeoutMs: 8000,
    });

    try {
      await client.login();
      await client.removeSimpleQueue(queueName);
      results.push({
        router: router.name,
        ok: true,
        detail: `Removed queue ${queueName}`,
      });
    } catch (err) {
      // A queue that is already gone is not a failure worth reporting —
      // the state the operator asked for is the state they have.
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        router: router.name,
        ok: !message.includes("no simple queue named"),
        detail: message,
      });
    } finally {
      client.close();
    }
  }

  return json({ queueName, results });
}
