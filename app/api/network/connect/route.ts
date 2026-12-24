import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { encryptSecret, secretContext } from "@/lib/crypto";
import { isAllowedRouterHost } from "@/lib/network/scan";
import { nasTargetsFrom } from "@/lib/network/nas";
import { RouterOsClient, RouterOsError } from "@/lib/network/routeros";
import { radiusServicesForNas } from "@/lib/network/radius-services";
import { directRouterAccessFailure } from "@/lib/network/router-target";

export const dynamic = "force-dynamic";

/**
 * Connect a router, end to end, in one press.
 *
 * THE REASON THIS EXISTS
 *
 * Registering a router and wiring it to the RADIUS server were two separate
 * jobs in two separate places, and the operator had to know that they were
 * two. That is exactly the kind of thing that makes an integration feel
 * slow: the person evaluating the platform is not an expert in somebody
 * else's network, and every step they have to discover is a step they
 * measure the product by.
 *
 * So this route does the whole thing:
 *
 *   1. log in to the router and read what it is
 *   2. save it against the operator, with the credentials encrypted
 *   3. write the four RADIUS settings into it
 *   4. read them back
 *
 * And it reports how long each part took, because "how fast does it
 * integrate" is the question being asked, and the answer should be a
 * measurement rather than an adjective.
 *
 * The shared secret is generated when the operator does not type one. The
 * router needs one and the platform needs one and they have to match, so
 * making the operator invent a matching pair by hand is a way of making
 * integration take longer than it needs to.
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
  let radiusSecret = "";
  let radiusServerIp = "";
  let coaPort = 3799;

  if (contentType.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    host = String(body.host ?? "").trim();
    port = body.port ? Number.parseInt(String(body.port), 10) : 8728;
    name = String(body.name ?? "").trim();
    routerUsername = String(body.routerUsername ?? "").trim();
    routerPassword = String(body.routerPassword ?? "");
    radiusSecret = String(body.radiusSecret ?? "");
    radiusServerIp = String(body.radiusServerIp ?? "").trim();
    coaPort = body.coaPort ? Number.parseInt(String(body.coaPort), 10) : 3799;
  } else {
    const form = await req.formData();
    host = String(form.get("host") ?? "").trim();
    port = Number.parseInt(String(form.get("port") ?? "8728"), 10);
    name = String(form.get("name") ?? "").trim();
    routerUsername = String(form.get("routerUsername") ?? "").trim();
    routerPassword = String(form.get("routerPassword") ?? "");
    radiusSecret = String(form.get("radiusSecret") ?? "");
    radiusServerIp = String(form.get("radiusServerIp") ?? "").trim();
    coaPort = Number.parseInt(String(form.get("coaPort") ?? "3799"), 10);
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
  if (!Number.isInteger(coaPort) || coaPort < 1 || coaPort > 65535) {
    return json({ error: "that is not a CoA port number" }, { status: 400 });
  }
  if (!routerUsername) routerUsername = "admin";
  if (!routerPassword) {
    return json(
      {
        error:
          "the RouterOS password is needed to finish the connection. It is stored encrypted and never shown again.",
      },
      { status: 400 },
    );
  }

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { radiusServerIp: true, name: true },
    }),
  );

  const serverIp = radiusServerIp || tenant?.radiusServerIp || null;
  if (!serverIp) {
    return json(
      {
        error:
          "no RADIUS server is set for this operator yet. Set it on the network page, and this connection will finish.",
      },
      { status: 400 },
    );
  }

  // The shared secret. One is made when the operator did not type one.
  const secret = radiusSecret || randomBytes(18).toString("hex");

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
    const resource = await client.systemResource();
    timings.read = Date.now() - readStart;
    identity = {
      model: resource["board-name"] ?? resource["model"] ?? null,
      version: resource["version"] ?? null,
      name: resource["board-name"] ?? null,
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
      where: { tenantId, nasName: host },
    });

    const data = {
      name: deviceName,
      ipAddress: host,
      routerUsername,
      routerPassword: encryptSecret(routerPassword, {
        context: secretContext(tenantId, "router_password"),
      }),
      radiusSecret: encryptSecret(secret, {
        context: secretContext(tenantId, "radius_secret"),
      }),
      radiusServerIp: serverIp,
      coaPort,
      apiPort: port,
      vendor: "mikrotik",
      wiringStatus: "unknown",
    };

    if (existing) {
      return tx.nasDevice.update({ where: { id: existing.id }, data });
    }
    return tx.nasDevice.create({
      data: { tenantId, nasName: host, shortName: null, ...data },
    });
  });
  timings.register = Date.now() - registerStart;

  // ---------------------------------------------------------------------
  // 3. Wire it, and 4. read it back.
  // ---------------------------------------------------------------------
  const target = nasTargetsFrom([device], tenantId)[0]!;

  let changes: Awaited<ReturnType<RouterOsClient["configureRadius"]>> = [];
  let checks: Awaited<ReturnType<RouterOsClient["verifyRadiusWiring"]>> = [];
  let failure: string | null = null;
  const services = await radiusServicesForNas(tenantId, device.id);

  try {
    const applyStart = Date.now();
    changes = await client.configureRadius({
      serverIp,
      secret: target.secret,
      coaPort,
      services,
    });
    timings.apply = Date.now() - applyStart;

    const verifyStart = Date.now();
    checks = await client.verifyRadiusWiring({ serverIp, coaPort, services });
    timings.verify = Date.now() - verifyStart;
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
  } finally {
    client.close();
  }

  const wired = failure === null && checks.every((c) => c.ok);
  timings.total = Date.now() - startedAt;

  await withTenant(tenantId, (tx) =>
    tx.nasDevice.update({
      where: { id: device.id },
      data: {
        wiringStatus: failure ? "broken" : wired ? "wired" : "broken",
        lastVerifiedAt: new Date(),
        healthStatus: failure ? "degraded" : "online",
        healthCheckedAt: new Date(),
      },
    }),
  );

  // Connecting a router is the moment an operator is most likely to need
  // to know what the platform did. The row records the router, the
  // verdict, and how long each step took.
  await audit(
    auditContext(auth.session, req),
    wired ? "router.wired" : "router.wire_failed",
    "nas_device",
    device.id,
    {
      after: {
        host,
        ok: wired,
        error: failure,
        identity: identity?.model ?? null,
        timings,
        checks: checks.map((c) => ({ step: c.step, ok: c.ok })),
      },
    },
  );

  return json({
    ok: wired,
    device: { id: device.id, name: device.name, host },
    identity,
    changes,
    checks,
    error: failure,
    timings,
  });
}
