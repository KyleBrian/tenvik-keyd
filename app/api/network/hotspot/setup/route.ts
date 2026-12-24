import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient } from "@/lib/network/routeros";
import { setupHotspotServerThroughConnector } from "@/lib/network/connector/wiring";


export const dynamic = "force-dynamic";

const NAME = /^[A-Za-z0-9._-]{1,48}$/;
const CIDR = /^(\d{1,3}\.){3}\d{1,3}\/24$/;
const RANGE = /^(\d{1,3}\.){3}\d{1,3}-(\d{1,3}\.){3}\d{1,3}$/;

/**
 * Set up a hotspot on a live MikroTik, through the RouterOS API.
 *
 * This is the action the operator used to paste into a terminal. It writes
 * the gateway address, the customer pool, the hotspot profile and the
 * hotspot server. Every name and range is checked before anything is
 * written, and the whole action is idempotent: a second run changes nothing.
 *
 * The values are the operator's own. Nothing here guesses an interface, a
 * subnet or a pool.
 */
export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const text = (key: string) =>
    typeof body[key] === "string" ? (body[key] as string).trim() : "";

  const nasDeviceId = text("nasDeviceId");
  const interfaceName = text("interfaceName");
  const addressCidr = text("addressCidr");
  const poolRange = text("poolRange");
  const poolName = text("poolName") || "tenvik-hotspot-pool";
  const serverName = text("serverName") || "tenvik-hotspot";
  const profileName = text("profileName") || "tenvik-hotspot";

  if (!nasDeviceId) return json({ error: "which router?" }, { status: 400 });
  if (!NAME.test(interfaceName)) {
    return json({ error: "choose the interface that carries customer traffic" }, { status: 400 });
  }
  if (!CIDR.test(addressCidr)) {
    return json(
      { error: "the gateway must be an IPv4 address with a /24 prefix, for example 10.20.0.1/24" },
      { status: 400 },
    );
  }
  if (!RANGE.test(poolRange)) {
    return json(
      { error: "the customer range must look like 10.20.0.10-10.20.0.254" },
      { status: 400 },
    );
  }
  if (!NAME.test(poolName) || !NAME.test(serverName) || !NAME.test(profileName)) {
    return json(
      { error: "pool, server and profile names may use letters, numbers, dot, dash and underscore" },
      { status: 400 },
    );
  }

  const session = auth.session;
  const routerSummary = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: nasDeviceId, tenantId: session.tenantId },
      select: { id: true, name: true, nasName: true, ipAddress: true, vendor: true },
    }),
  );
  if (!routerSummary) return json({ error: "that router is not registered" }, { status: 404 });
  if (routerSummary.vendor.toLowerCase() !== "mikrotik") {
    return json({
      error: "Tenvik currently supports MikroTik RouterOS only; " + routerSummary.vendor + " has no network-management adapter.",
      detail: null,
    }, { status: 400 });
  }

  const connectorOutcome = await setupHotspotServerThroughConnector({
    tenantId: session.tenantId,
    nasDeviceId: routerSummary.id,
    serverName,
    interfaceName,
    addressCidr,
    poolName,
    poolRange,
    profileName,
  }).catch((error) => ({
    status: "failed" as const,
    detail: error instanceof Error ? error.message : String(error),
    setupChanges: undefined,
  }));

  if (connectorOutcome.status !== "unmanaged") {
    const ok = connectorOutcome.status === "applied";
    if (ok) {
      await withTenant(session.tenantId, (tx) =>
        tx.nasDevice.update({ where: { id: routerSummary.id }, data: { lastVerifiedAt: new Date() } }),
      );
    }
    await audit(
      auditContext(session, req),
      ok ? "hotspot.configured" : "hotspot.configure_failed",
      "nas_device",
      routerSummary.id,
      { after: { interface: interfaceName, addressCidr, poolRange, serverName, profileName, ok, error: ok ? null : connectorOutcome.detail } },
    );
    return json({
      ok,
      router: { id: routerSummary.id, name: routerSummary.name, host: routerSummary.ipAddress ?? routerSummary.nasName },
      changes: connectorOutcome.setupChanges ?? [{
        step: "connector operation",
        action: connectorOutcome.status === "pending" ? "unchanged" : "failed",
        detail: connectorOutcome.detail,
      }],
      error: ok ? null : connectorOutcome.detail,
      connector: true,
    });
  }

  // Only unbound routers use the cloud-side direct API path.
  // A bound router never falls back when its connector is unavailable.
  const resolved = await resolveRouter(session.tenantId, nasDeviceId);
  if (!resolved.ok) {
    return json({ error: resolved.error, detail: resolved.detail }, { status: resolved.status });
  }
  const router = resolved.router;

  const client = new RouterOsClient({
    host: router.host,
    port: router.apiPort,
    username: router.username,
    password: router.password,
    timeoutMs: 15000,
  });

  let changes: Awaited<ReturnType<RouterOsClient["ensureHotspotServer"]>> = [];
  let failure: string | null = null;

  try {
    await client.login();
    changes = await client.ensureHotspotServer({
      serverName,
      interfaceName,
      addressCidr,
      poolName,
      poolRange,
      profileName,
    });
  } catch (error) {
    failure =
      error instanceof Error
        ? error.message
        : "the router did not answer the RouterOS API";
  } finally {
    client.close();
  }

  const failedStep = changes.find((change) => change.action === "failed");
  const ok = failure === null && !failedStep;

  await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.update({
      where: { id: router.id },
      data: { lastVerifiedAt: new Date() },
    }),
  );

  await audit(
    auditContext(session, req),
    ok ? "hotspot.configured" : "hotspot.configure_failed",
    "nas_device",
    router.id,
    {
      after: {
        host: router.host,
        interface: interfaceName,
        addressCidr,
        poolRange,
        serverName,
        profileName,
        ok,
        error: failure ?? failedStep?.detail ?? null,
      },
    },
  );

  return json({
    ok,
    router: { id: router.id, name: router.name, host: router.host },
    changes,
    error: failure ?? failedStep?.detail ?? null,
  });
}
