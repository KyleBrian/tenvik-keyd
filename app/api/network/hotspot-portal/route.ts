import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient, RouterOsError } from "@/lib/network/routeros";
import { hotspotPortalProfilesReady } from "@/lib/hotspot/router-binding";
import { walledGardenHosts } from "@/lib/network/walled-garden";
import { wireHotspotPortalThroughConnector } from "@/lib/network/connector/wiring";
import { portalHttpServer } from "@/lib/hotspot/portal";
import { requestOriginOrNull } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

/**
 * Point the router's hotspot at the operator's portal.
 *
 * Connector-bound routers are configured on the site LAN. Only routers
 * without a connector binding use the direct cloud RouterOS transport.
 * Both paths require verified read-back before reporting success.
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

  const routerSummary = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId },
      select: { id: true, name: true, nasName: true, ipAddress: true, vendor: true },
    }),
  );
  if (!routerSummary) return json({ error: "that router is not registered" }, { status: 404 });
  if (routerSummary.vendor.toLowerCase() !== "mikrotik") {
    return json({
      error: `Tenvik currently supports MikroTik RouterOS only; ${routerSummary.vendor} has no network-management adapter.`,
      detail: null,
    }, { status: 400 });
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

  const requestOrigin = await requestOriginOrNull();
  const portalUrl = portalHttpServer(tenant.slug, requestOrigin);
  const hosts = walledGardenHosts({
    appUrl: requestOrigin ?? process.env.APP_URL,
  });

  // A bound router is reached only through its local connector. This branch
  // runs before resolving or decrypting cloud-side RouterOS credentials.
  const connectorOutcome = await wireHotspotPortalThroughConnector({
    tenantId,
    nasDeviceId: routerSummary.id,
    portalUrl,
    walledGardenHosts: hosts,
  }).catch((err) => ({
    status: "failed" as const,
    detail: err instanceof Error ? err.message : String(err),
  }));

  if (connectorOutcome.status !== "unmanaged") {
    const ok = connectorOutcome.status === "applied";
    if (ok) {
      await withTenant(tenantId, (tx) =>
        tx.nasDevice.update({
          where: { id: routerSummary.id },
          data: { hotspotPortal: true },
        }),
      );
    }
    return json({
      ok,
      router: { id: routerSummary.id, name: routerSummary.name },
      portalUrl,
      changes: "changes" in connectorOutcome ? connectorOutcome.changes ?? [] : [],
      readBack: null,
      error:
        connectorOutcome.status === "failed" || connectorOutcome.status === "pending"
          ? connectorOutcome.detail
          : null,
      connector: true,
      commands: [],
      notes: [
        "The local connector performs the portal installation and confirms the result by RouterOS read-back.",
        "The Tenvik portal hostname and payment-provider hosts must be present in the walled garden.",
      ],
    });
  }

  const resolved = await resolveRouter(tenantId, nasDeviceId);
  if (!resolved.ok) {
    return json(
      { error: resolved.error, detail: resolved.detail },
      { status: resolved.status },
    );
  }
  const router = resolved.router;

  const client = new RouterOsClient({
    host: router.host,
    port: router.apiPort,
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
      portalUrl,
      routerId: router.id,
      walledGardenHosts: hosts,
    });
    readBack = await client.readHotspotPortal();

    const profilesReady = hotspotPortalProfilesReady(
      readBack.hotspotServers,
      readBack.profiles,
    );
    const gardenReady = hosts.every((host) =>
      readBack?.walledGarden.includes(host),
    );
    if (!readBack.portalLoginPagePresent || !profilesReady || !gardenReady) {
      failure =
        "RouterOS did not confirm the local Tenvik login page, active hotspot profile and walled-garden entries.";
    }
  } catch (err) {
    const base =
      err instanceof RouterOsError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    failure = /timed out/i.test(base)
      ? `${base} — the router did not answer. Check that the router's API address is reachable from the platform, then try again.`
      : base;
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
    portalUrl,
    changes,
    readBack,
    error: failure,
    commands: [
      "# The local login.html redirect page is generated and written by the Tenvik RouterOS API action.",
      ...hosts.map((host) => `/ip hotspot walled-garden add dst-host=${host}`),
      ...(readBack?.profiles ?? []).map(
        (profile) =>
          `/ip hotspot profile set [find name=${profile.name}] html-directory-override=${profile.htmlDirectoryOverride} login-by=${profile.loginBy} http-cookie-lifetime=72h`,
      ),
    ],
    notes: [
      "RouterOS serves a local login.html page that forwards link-login, link-orig, chap-id, chap-challenge and the registered router ID to Tenvik.",
      "Tenvik calculates the HTTP-CHAP response and submits it to the validated router /login endpoint.",
      "The Tenvik portal hostname and payment-provider hosts must be present in the walled garden.",
    ],
  });
}
