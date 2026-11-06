import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient, RouterOsError } from "@/lib/network/routeros";
import { walledGardenHosts } from "@/lib/network/walled-garden";
import { portalHttpServer } from "@/lib/hotspot/portal";

export const dynamic = "force-dynamic";

/**
 * Point the router's hotspot at the operator's portal.
 *
 * Four things are written:
 *
 *   1. The portal's address, so the customer's phone is sent to the
 *      operator's own login page instead of MikroTik's.
 *   2. The walled garden, so the customer can reach that page — and the
 *      payment provider — before the session exists.
 *   3. The "mac-cookie" login method, so the router remembers the phone
 *      and logs the customer back in by itself. This is the setting that
 *      decides whether a customer who falls off has to find their code
 *      again.
 *   4. The cookie lifetimes, which are how long that memory lasts.
 *
 * The commands are also returned, because an operator who prefers to run
 * them in the terminal should be able to.
 */
export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const tenantId = auth.session.tenantId;

  const contentType = req.headers.get("content-type") ?? "";
  let nasDeviceId = "";

  if (contentType.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    nasDeviceId = String(body.nasDeviceId ?? "").trim();
  } else {
    const form = await req.formData();
    nasDeviceId = String(form.get("nasDeviceId") ?? "").trim();
  }

  if (!nasDeviceId) {
    return json({ error: "which router?" }, { status: 400 });
  }

  const resolved = await resolveRouter(tenantId, nasDeviceId);
  if (!resolved.ok) {
    return json(
      { error: resolved.error, detail: resolved.detail },
      { status: resolved.status },
    );
  }

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { slug: true, name: true },
    }),
  );
  if (!tenant) {
    return json({ error: "this operator is not set up" }, { status: 404 });
  }

  const httpServer = portalHttpServer(tenant.slug);
  const hosts = walledGardenHosts({ appUrl: process.env.APP_URL });

  const router = resolved.router;
  const client = new RouterOsClient({
    host: router.host,
    username: router.username,
    password: router.password,
    timeoutMs: 10000,
  });

  let changes: Awaited<ReturnType<RouterOsClient["configureHotspotPortal"]>> = [];
  let readBack: Awaited<ReturnType<RouterOsClient["readHotspotPortal"]>> | null =
    null;
  let failure: string | null = null;

  try {
    await client.login();
    changes = await client.configureHotspotPortal({
      httpServer,
      walledGardenHosts: hosts,
    });
    readBack = await client.readHotspotPortal();
  } catch (err) {
    failure =
      err instanceof RouterOsError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
  } finally {
    client.close();
  }

  if (!failure) {
    await withTenant(tenantId, (tx) =>
      tx.nasDevice.update({
        where: { id: router.id },
        data: { hotspotPortal: true },
      }),
    );
  }

  return json({
    ok: failure === null,
    router: { id: router.id, name: router.name },
    portalUrl: httpServer,
    changes,
    readBack,
    error: failure,
    commands: [
      `/ip hotspot set [find] http-server=${httpServer}`,
      ...hosts.map((host) => `/ip hotspot walled-garden add dst-host=${host}`),
      "/ip hotspot profile set [find name=default] login-by=mac-cookie,cookie,http-chap add-mac-cookie=yes mac-cookie-timeout=72h http-cookie-lifetime=72h",
    ],
    notes: [
      `MikroTik sends the customer to ${httpServer}/login — the "/login" is appended by the router.`,
      "The walled garden is what lets a customer who has not paid reach the page that takes their payment.",
      "mac-cookie is what reconnects the customer automatically when they come back to the wifi.",
    ],
  });
}
