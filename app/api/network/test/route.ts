import { NextResponse } from "next/server";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { testRouterConnection } from "@/lib/network/routeros";
import { testRadiusAuth } from "@/lib/network/radius-client";

/**
 * Connectivity test for a registered router.
 *
 * Runs two independent checks:
 *   1. RouterOS API — can we log in to the router and read its config?
 *   2. RADIUS auth  — can we complete a real Access-Request against it?
 *
 * The second is the one that matters. A router that answers the RADIUS port
 * but rejects the request because the shared secret differs is the most
 * common failure, and a TCP reachability check cannot detect it.
 */
export async function POST(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const form = await req.formData();
  const nasDeviceId = form.get("nasDeviceId");
  const testUsername = form.get("testUsername")?.toString();
  const testPassword = form.get("testPassword")?.toString();

  if (typeof nasDeviceId !== "string") {
    return NextResponse.json({ error: "nasDeviceId required" }, { status: 400 });
  }

  const device = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId: session.tenantId },
    }),
  );

  if (!device) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const routeros = await testRouterConnection({
    host: device.nasName,
    username: process.env.ROUTEROS_USER ?? "admin",
    password: process.env.ROUTEROS_PASSWORD ?? "",
    timeoutMs: 6000,
  });

  let radius: Awaited<ReturnType<typeof testRadiusAuth>> | null = null;
  if (testUsername && testPassword) {
    radius = await testRadiusAuth({
      nasIp: device.nasName,
      secret: device.secret,
      username: testUsername,
      password: testPassword,
      timeoutMs: 5000,
    });
  }

  return NextResponse.json({ device: device.name, routeros, radius });
}
