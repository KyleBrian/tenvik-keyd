import { NextResponse } from "next/server";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { testRouterConnection } from "@/lib/network/routeros";
import { testRadiusAuth } from "@/lib/network/radius-client";
import { nasTargetsFrom } from "@/lib/network/nas";
import { directRouterAccessFailure } from "@/lib/network/router-target";

/**
 * Connectivity test for a registered router.
 *
 * Runs two independent checks:
 *   1. RouterOS API — can we log in to the router and read its config?
 *   2. RADIUS auth  — can we complete a real Access-Request?
 *
 * The second is the one that matters. A router that answers the RADIUS port
 * but rejects the request because the shared secret differs is the most
 * common failure, and a TCP reachability check cannot detect it.
 *
 * The Access-Request goes to the FreeRADIUS server, not to the router. A
 * MikroTik is a RADIUS client: it sends requests to the server, it does not
 * answer them. Sending it to the router was checking the wrong host, and
 * it could never succeed.
 */
export async function POST(req: Request) {
  // A network read, so it takes the network permission. It reaches out to a
  // router and to the RADIUS server, and it answers with the router's
  // identity, so "is this any member of staff" is not a wide enough gate.
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();
  const nasDeviceId = form.get("nasDeviceId");
  const testUsername = form.get("testUsername")?.toString();
  const testPassword = form.get("testPassword")?.toString();

  if (typeof nasDeviceId !== "string") {
    return NextResponse.json({ error: "nasDeviceId required" }, { status: 400 });
  }

  const tenantId = session.tenantId;

  const device = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        ipAddress: true,
        coaPort: true,
        apiPort: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        radiusServerIp: true,
      },
    }),
  );

  if (!device) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const connectorBlock = await directRouterAccessFailure(tenantId, device.id);
  if (connectorBlock) {
    return NextResponse.json(
      { error: connectorBlock.error, detail: connectorBlock.detail },
      { status: 409 },
    );
  }

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { radiusServerIp: true },
    }),
  );

  const target = nasTargetsFrom(
    [{ ...device, vendor: "mikrotik" }],
    tenantId,
  )[0]!;

  const radiusServerIp =
    device.radiusServerIp ?? tenant?.radiusServerIp ?? null;

  // The router's own credentials when it has them, the environment ones
  // otherwise.
  const username = target.routerUsername ?? process.env.ROUTEROS_USER ?? "admin";
  const password = target.routerPassword ?? process.env.ROUTEROS_PASSWORD ?? "";

  const routeros = await testRouterConnection({
    host: device.ipAddress ?? device.nasName,
    port: device.apiPort,
    username,
    password,
    radiusIp: radiusServerIp ?? undefined,
    timeoutMs: 6000,
  });

  let radius: Awaited<ReturnType<typeof testRadiusAuth>> | null = null;
  if (testUsername && testPassword && radiusServerIp && target.secret) {
    radius = await testRadiusAuth({
      nasIp: radiusServerIp,
      secret: target.secret,
      username: testUsername,
      password: testPassword,
      timeoutMs: 5000,
    });
  }

  return NextResponse.json({
    device: device.name,
    radiusServerIp,
    routeros,
    radius,
  });
}
