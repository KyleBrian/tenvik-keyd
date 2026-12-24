/**
 * The hotspot walled garden.
 *
 * The list of destinations a hotspot customer can reach BEFORE their
 * session is fully established.
 *
 * This is what makes it possible for a walk-in customer to buy a voucher
 * with their phone. Without it, the payment provider's host is unreachable
 * until the session is established, and the session cannot be established
 * until they pay.
 *
 * The walled garden is access control, so the operator sees what would
 * change before anything changes.
 */

import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { readRouterPassword } from "@/lib/network/router-credentials";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { RouterOsClient } from "@/lib/network/routeros";
import { directRouterAccessFailure } from "@/lib/network/router-target";
import {
  previewWalledGarden,
  walledGardenHosts,
} from "@/lib/network/walled-garden";

export const dynamic = "force-dynamic";

/**
 * Read the walled garden, and what it would become.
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

  const url = new URL(request.url);
  const nasDeviceId = url.searchParams.get("nasDeviceId");

  const desired = walledGardenHosts({
    appUrl: process.env.APP_URL,
  });

  if (!nasDeviceId) {
    return json({ desired });
  }

  const device = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId: session.tenantId },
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

  if (!device) {
    return json(
      { error: "not_found", message: "That router does not exist" },
      { status: 404 },
    );
  }

  const connectorBlock = await directRouterAccessFailure(session.tenantId, device.id);
  if (connectorBlock) {
    return json(
      { error: "connector_managed", message: connectorBlock.error, detail: connectorBlock.detail },
      { status: 409 },
    );
  }

  const username =
    device.routerUsername ??
    (device.routerPassword ? null : process.env.ROUTEROS_USER ?? null);

  // The stored password is DECRYPTED before it is used — see the note in
  // `readRouterPassword`.
  const password = readRouterPassword(
    session.tenantId,
    device.routerPassword,
    device.routerUsername,
  );

  if (!username || !password) {
    return json(
      {
        desired,
        error:
          "No RouterOS credentials are configured for this router, so the " +
          "walled garden cannot be read from it",
      },
      { status: 409 },
    );
  }

  const client = new RouterOsClient({
    host: device.nasName,
    port: device.apiPort,
    username,
    password,
    timeoutMs: 8000,
  });

  try {
    await client.login();
    const current = await client.listWalledGarden();
    const preview = previewWalledGarden(current, desired);

    return json({
      router: device.name,
      desired,
      current: preview.current,
      toAdd: preview.toAdd,
      toRemove: preview.toRemove,
      unchanged: preview.unchanged,
    });
  } catch (err) {
    return json(
      {
        desired,
        error:
          err instanceof Error
            ? err.message
            : "The router could not be reached",
      },
      { status: 502 },
    );
  } finally {
    client.close();
  }
}

/**
 * Apply the walled garden.
 */
export async function POST(request: Request) {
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

  let body: { nasDeviceId?: string; apply?: boolean };
  try {
    body = await request.json();
  } catch {
    return json(
      { error: "invalid_body", message: "The body must be JSON" },
      { status: 400 },
    );
  }

  if (!body.nasDeviceId) {
    return json(
      {
        error: "invalid_request",
        message: "A nasDeviceId is required",
      },
      { status: 400 },
    );
  }

  const device = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: body.nasDeviceId, tenantId: session.tenantId },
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

  if (!device) {
    return json(
      { error: "not_found", message: "That router does not exist" },
      { status: 404 },
    );
  }

  const connectorBlock = await directRouterAccessFailure(session.tenantId, device.id);
  if (connectorBlock) {
    return json(
      { error: "connector_managed", message: connectorBlock.error, detail: connectorBlock.detail },
      { status: 409 },
    );
  }

  const username =
    device.routerUsername ??
    (device.routerPassword ? null : process.env.ROUTEROS_USER ?? null);

  // The stored password is DECRYPTED before it is used — see the note in
  // `readRouterPassword`.
  const password = readRouterPassword(
    session.tenantId,
    device.routerPassword,
    device.routerUsername,
  );

  if (!username || !password) {
    return json(
      {
        error: "no_credentials",
        message:
          "No RouterOS credentials are configured for this router, so the " +
          "walled garden cannot be applied to it",
      },
      { status: 409 },
    );
  }

  const desired = walledGardenHosts({ appUrl: process.env.APP_URL });
  const client = new RouterOsClient({
    host: device.nasName,
    port: device.apiPort,
    username,
    password,
    timeoutMs: 8000,
  });

  const added: string[] = [];
  const removed: string[] = [];
  const failed: Array<{ item: string; reason: string }> = [];

  try {
    await client.login();
    const current = await client.listWalledGarden();
    const preview = previewWalledGarden(current, desired);

    if (body.apply !== false) {
      for (const host of preview.toAdd) {
        try {
          await client.addWalledGarden(host);
          added.push(host);
        } catch (err) {
          failed.push({
            item: host,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      }

      for (const host of preview.toRemove) {
        try {
          await client.removeWalledGarden(host);
          removed.push(host);
        } catch (err) {
          failed.push({
            item: host,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    return json({
      applied: body.apply !== false,
      router: device.name,
      added: body.apply === false ? preview.toAdd : added,
      removed: body.apply === false ? preview.toRemove : removed,
      unchanged: preview.unchanged,
      failed,
    });
  } catch (err) {
    return json(
      {
        error: "router_unreachable",
        message:
          err instanceof Error
            ? err.message
            : "The router could not be reached",
      },
      { status: 502 },
    );
  } finally {
    client.close();
  }
}
