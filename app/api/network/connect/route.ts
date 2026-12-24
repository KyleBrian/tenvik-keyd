import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { encryptSecret, secretContext } from "@/lib/crypto";
import { isAllowedRouterHost } from "@/lib/network/scan";
import { RouterOsClient, RouterOsError } from "@/lib/network/routeros";
import { directRouterAccessFailure } from "@/lib/network/router-target";

export const dynamic = "force-dynamic";

/**
 * Connect and register a MikroTik without changing its configuration.
 *
 * This legacy direct-transport route is available only where the hosted
 * runtime can genuinely reach the router. Private-LAN routers use the local
 * Windows connector instead. Both paths use the established RouterOS API
 * implementation; connector-bound routers are never sent through this route.
 *
 * Initial connection is read-only: authenticate, read system identity and
 * resources, and persist encrypted RouterOS credentials. RADIUS is an
 * optional, separate configuration workflow and is not a prerequisite.
 */

export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const tenantId = auth.session.tenantId;

  const contentType = req.headers.get("content-type") ?? "";
  let host = "";
  let port = 8728;
  let name = "";
  let routerUsername = "";
  let routerPassword = "";

  if (contentType.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    host = String(body.host ?? "").trim();
    port = body.port ? Number.parseInt(String(body.port), 10) : 8728;
    name = String(body.name ?? "").trim();
    routerUsername = String(body.routerUsername ?? "").trim();
    routerPassword = String(body.routerPassword ?? "");
  } else {
    const form = await req.formData();
    host = String(form.get("host") ?? "").trim();
    port = Number.parseInt(String(form.get("port") ?? "8728"), 10);
    name = String(form.get("name") ?? "").trim();
    routerUsername = String(form.get("routerUsername") ?? "").trim();
    routerPassword = String(form.get("routerPassword") ?? "");
  }

  if (!host) {
    return json({ error: "which router?" }, { status: 400 });
  }
  const existingRouter = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { tenantId, OR: [{ nasName: host }, { ipAddress: host }] },
      select: { id: true },
    }),
  );
  if (existingRouter) {
    const connectorBlock = await directRouterAccessFailure(tenantId, existingRouter.id);
    if (connectorBlock) {
      return json(
        { error: connectorBlock.error, detail: connectorBlock.detail },
        { status: 409 },
      );
    }
  }

  if (!isAllowedRouterHost(host)) {
    return json(
      {
        error:
          "that address cannot be reached. Give the router's own IP address on your network.",
      },
      { status: 400 },
    );
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return json({ error: "that is not a port number" }, { status: 400 });
  }
  if (!routerUsername) routerUsername = "admin";
  // Empty passwords are valid input for RouterOS accounts that have not
  // had a password assigned yet. RouterOS itself decides whether it accepts it.

  const timings: Record<string, number> = {};
  const startedAt = Date.now();

  // ---------------------------------------------------------------------
  // 1. Read the router. The model and the version come from here, and a
  //    wrong password is reported here rather than three steps later.
  // ---------------------------------------------------------------------
  const client = new RouterOsClient({
    host,
    port,
    username: routerUsername,
    password: routerPassword,
    timeoutMs: 8000,
  });

  let identity: {
    model: string | null;
    version: string | null;
    name: string | null;
    uptime: string | null;
  } = { model: null, version: null, name: null, uptime: null };

  try {
    const readStart = Date.now();
    await client.login();
    const [resource, routerIdentity] = await Promise.all([
      client.systemResource(),
      client.systemIdentity(),
    ]);
    timings.read = Date.now() - readStart;
    identity = {
      model: resource["board-name"] ?? resource["model"] ?? null,
      version: resource["version"] ?? null,
      name: routerIdentity ?? null,
      uptime: resource["uptime"] ?? null,
    };
  } catch (err) {
    client.close();
    return json(
      {
        error:
          err instanceof RouterOsError
            ? err.message
            : `could not reach the router: ${err instanceof Error ? err.message : String(err)}`,
        detail: err instanceof RouterOsError ? (err.detail ?? null) : null,
        stage: "read",
      },
      { status: 502 },
    );
  }

  // ---------------------------------------------------------------------
  // 2. Save the router. An address that is already registered is updated
  //    rather than refused: the operator is reconnecting a router they have
  //    already met, and being told "already exists" helps nobody.
  // ---------------------------------------------------------------------
  const registerStart = Date.now();
  const deviceName = name || identity.name || host;

  const device = await withTenant(tenantId, async (tx) => {
    const existing = await tx.nasDevice.findFirst({
      where: { tenantId, OR: [{ nasName: host }, { ipAddress: host }] },
    });

    const data = {
      name: deviceName,
      ipAddress: host,
      routerUsername,
      // Encrypt even an empty password so storage remains consistently protected.
      routerPassword: encryptSecret(routerPassword, {
        context: secretContext(tenantId, "router_password"),
      }),
      apiPort: port,
      vendor: "mikrotik",
      model: identity.model,
      osVersion: identity.version,
      routerIdentity: identity.name,
      lastSyncedAt: new Date(),
      lastSeenAt: new Date(),
      healthStatus: "online",
      healthCheckedAt: new Date(),
      healthError: null,
    };

    if (existing) {
      return tx.nasDevice.update({ where: { id: existing.id }, data });
    }
    return tx.nasDevice.create({
      data: { tenantId, nasName: host, shortName: null, ...data },
    });
  });
  timings.register = Date.now() - registerStart;
  timings.total = Date.now() - startedAt;
  client.close();


  // Connecting a router is the moment an operator is most likely to need
  // to know what the platform did. The row records the router, the
  // verdict, and how long each step took.
  await audit(
    auditContext(auth.session, req),
    "router.connected",
    "nas_device",
    device.id,
    {
      after: {
        host,
        ok: true,
        identity: identity.model,
        routerIdentity: identity.name,
        timings,
      },
    },
  );

  return json({
    ok: true,
    connected: true,
    device: { id: device.id, name: device.name, host },
    identity,
    changes: [],
    checks: [],
    error: null,
    timings,
  });
}
