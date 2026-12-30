/**
 * Check one router, now.
 *
 * THE BUTTON ON THE ROUTER PAGE
 *
 * The operator wants to know one thing: is this router up? Not "was it up
 * when the last scheduled job ran" — now. A router that went down four
 * minutes after the probe is a router that is down, and the screen must
 * be able to say so.
 *
 * WHAT IT DOES
 *
 * It logs in over the RouterOS API, reads the router's identity, its DHCP
 * leases, its live sessions and its traffic counters, and writes the
 * result onto the router row and into the health history. So the check is
 * not a one-off read that vanishes: it is the same observation the
 * scheduled probe makes, made on demand.
 *
 * WHY IT ANSWERS IN PLAIN LANGUAGE
 *
 * "ETIMEDOUT" tells an operator nothing they can act on. The result
 * says what happened in a sentence: the router did not answer, here is
 * the address, here is how long the platform waited, and here is what to
 * do about it.
 *
 * WHY A FAILURE IS NOT AN ERROR
 *
 * A router that cannot be reached is the ordinary case for this button.
 * The endpoint answers 200 with `reachable: false` and the reason. An
 * operator pressing "check" on a dead router has been told what they
 * asked for.
 */

import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { audit, auditContext } from "@/lib/audit";
import { readRouterLive } from "@/lib/network/router-detail";
import { readRouterResourcesThroughConnector } from "@/lib/network/connector/wiring";
import { routerGatewayConfigured } from "@/lib/network/router-gateway";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const { id } = await params;
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (!jobId) return json({ error: "jobId is required" }, { status: 400 });

  const job = await withTenant(auth.session.tenantId, (tx) =>
    tx.discoveryJob.findFirst({
      where: {
        id: jobId,
        tenantId: auth.session.tenantId,
        target: id,
        scope: "router_check",
      },
      select: { id: true, status: true, error: true, diagnostics: true },
    }),
  );
  if (!job) return json({ error: "that router check job was not found" }, { status: 404 });

  if (job.status === "pending" || job.status === "running") {
    return json({ pending: true, summary: "The LAN agent is checking the router.", detail: null });
  }
  if (job.status === "failed") {
    const failure = job.error ?? "the router check failed";
    return json({ pending: false, ok: false, reachable: false, error: failure, summary: "The router check failed.", detail: failure });
  }

  const diagnostics =
    job.diagnostics && typeof job.diagnostics === "object"
      ? (job.diagnostics as Record<string, unknown>)
      : {};
  const reachable = diagnostics.reachable === true;
  const model = typeof diagnostics.model === "string" ? diagnostics.model : null;
  const version = typeof diagnostics.version === "string" ? diagnostics.version : null;
  const uptimeSeconds =
    typeof diagnostics.uptimeSeconds === "number" ? diagnostics.uptimeSeconds : null;
  const error = typeof diagnostics.error === "string" ? diagnostics.error : null;

  return json({
    pending: false,
    ok: reachable,
    reachable,
    summary: reachable
      ? "The LAN agent confirmed the router is reachable."
      : "The router did not answer.",
    detail: reachable
      ? [
          model ? `It is a ${model}.` : null,
          version ? `RouterOS ${version}.` : null,
          uptimeSeconds !== null ? `Uptime ${uptimeSeconds} seconds.` : null,
        ]
          .filter(Boolean)
          .join(" ") || "RouterOS system resources were read successfully."
      : (error ?? "the router did not answer"),
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const { id } = await params;

  // The observation is recorded, so the check is part of the router's
  // history rather than a reading that disappears when the page is
  // closed. It is written exactly the way the scheduled probe writes it,
  // so the two cannot disagree.
  const router = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id, tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        siteId: true,
        nasName: true,
        ipAddress: true,
        lastRxBytes: true,
        lastTxBytes: true,
        site: { select: { name: true } },
      },
    }),
  );

  if (!router) {
    return json(
      { error: "that router is not registered in this workspace" },
      { status: 404 },
    );
  }

  // Connector-bound routers are checked from the site LAN. If the
  // connector is unavailable, fail closed and preserve the last-known
  // health state; never try a cloud TCP connection to a private address.
  const remote = routerGatewayConfigured()
    ? ({ status: "unmanaged" } as const)
    : await readRouterResourcesThroughConnector({
        tenantId: session.tenantId,
        nasDeviceId: router.id,
      });

  if (remote.status !== "unmanaged") {
    if (remote.status === "pending") {
      return json(
        {
          ok: false,
          reachable: null,
          pending: true,
          summary: "The remote router check is still pending.",
          detail: remote.detail,
        },
        { status: 202 },
      );
    }

    if (remote.status === "failed") {
      return json(
        {
          ok: false,
          reachable: null,
          error: remote.detail,
          summary: "The local connector could not confirm router health.",
          detail: remote.detail,
        },
        { status: 503 },
      );
    }

    const checkedAt = new Date();
    const attributes = remote.attributes;
    const version = attributes.version ?? null;
    const uptime = attributes.uptime ?? null;
    const uptimeSeconds = uptime ? parseRouterOsUptime(uptime) : null;
    const model = attributes["board-name"] ?? attributes.platform ?? null;

    await withTenant(session.tenantId, async (tx) => {
      try {
        await tx.routerHealth.create({
          data: {
            tenantId: session.tenantId,
            nasDeviceId: router.id,
            ok: true,
            version,
            uptimeSeconds,
            rxBytes: router.lastRxBytes,
            txBytes: router.lastTxBytes,
            error: null,
            checkedAt,
          },
        });
      } catch {
        // Health history is best-effort; the current router state is primary.
      }

      await tx.nasDevice.update({
        where: { id: router.id },
        data: {
          healthStatus: "online",
          healthCheckedAt: checkedAt,
          healthError: null,
          ...(version ? { osVersion: version } : {}),
          ...(model ? { model } : {}),
        },
      });
    });

    await audit(
      auditContext(session, request),
      "router.updated",
      "nas_device",
      router.id,
      {
        after: {
          reachable: true,
          transport: "site_connector",
          connector: remote.connectorName,
          checkedAt: checkedAt.toISOString(),
        },
      },
    );

    return json({
      ok: true,
      reachable: true,
      transport: "site_connector",
      checkedAt: checkedAt.toISOString(),
      summary: `${remote.connectorName} confirmed the router is reachable.`,
      detail: [
        model ? `It is a ${model}.` : null,
        version ? `RouterOS ${version}.` : null,
        uptime ? `Uptime ${uptime}.` : null,
      ].filter(Boolean).join(" ") || "RouterOS system resources were read successfully.",
      identity: { model, version, uptime, freeMemory: attributes["free-memory"] ?? null, cpuLoad: attributes["cpu-load"] ?? null },
    });
  }

  // No connector binding exists. When the router is on a private LAN and
  // this site has a LAN agent, queue the check for that agent instead of
  // trying to open a cloud socket to a private address.
  const siteId = router.siteId;
  if (!routerGatewayConfigured() && siteId) {
    const collectorState = await withTenant(session.tenantId, async (tx) => {
      const active = await tx.siteCollector.findFirst({
        where: { tenantId: session.tenantId, siteId, status: "online" },
        orderBy: { lastSeenAt: "desc" },
        select: { id: true, name: true, status: true },
      });
      if (active) return { kind: "online" as const, collector: active };
      const inactive = await tx.siteCollector.findFirst({
        where: { tenantId: session.tenantId, siteId, status: { not: "revoked" } },
        orderBy: { updatedAt: "desc" },
        select: { id: true, name: true, status: true },
      });
      return inactive
        ? { kind: "inactive" as const, collector: inactive }
        : { kind: "none" as const };
    });

    if (collectorState.kind === "online") {
      const job = await withTenant(session.tenantId, (tx) =>
        tx.discoveryJob.create({
          data: {
            tenantId: session.tenantId,
            siteId,
            scope: "router_check",
            target: router.id,
            status: "pending",
            trigger: "collector",
          },
          select: { id: true },
        }),
      );
      return json(
        {
          ok: false,
          reachable: null,
          pending: true,
          jobId: job.id,
          summary: "Check sent to the LAN agent.",
          detail: `${collectorState.collector.name} will check ${router.name} and report back.`,
        },
        { status: 202 },
      );
    }

    const host = router.ipAddress ?? router.nasName;
    if (isPrivateHost(host)) {
      const siteName = router.site?.name ?? "this site";
      if (collectorState.kind === "inactive") {
        return json(
          {
            error: `The LAN agent "${collectorState.collector.name}" for ${siteName} is ${collectorState.collector.status}. Start the agent on that LAN, then try Check again.`,
          },
          { status: 503 },
        );
      }
      return json(
        {
          error: `This router is on a private LAN, so the cloud cannot reach it. Enroll and start a LAN agent for ${siteName}, then try Check again.`,
        },
        { status: 503 },
      );
    }
  }

  // No connector binding exists, so retain the direct path for routers
  // that are intentionally reachable from the hosted runtime.
  const live = await readRouterLive(session.tenantId, id);

  const checkedAt = new Date();

  await withTenant(session.tenantId, async (tx) => {
    // The health row is the history. A row that cannot be written must
    // not fail the check — the answer the operator asked for is the
    // answer in the response, not the row.
    try {
      await tx.routerHealth.create({
        data: {
          tenantId: session.tenantId,
          nasDeviceId: router.id,
          ok: live.reachable,
          version: live.identity?.version ?? null,
          uptimeSeconds: live.identity?.uptime
            ? parseRouterOsUptime(live.identity.uptime)
            : null,
          rxBytes: live.traffic?.rxBytes ?? 0n,
          txBytes: live.traffic?.txBytes ?? 0n,
          error: live.reachable
            ? null
            : (live.error ?? "the router did not answer"),
          checkedAt,
        },
      });
    } catch {
      // Nothing to do. The state on the router row below is what the
      // screens read.
    }

    // The CURRENT state, on the router row. This is the fast answer:
    // "which routers are off" is a column read rather than a scan of
    // the history.
    await tx.nasDevice.update({
      where: { id: router.id },
      data: {
        healthStatus: live.reachable ? "online" : "offline",
        healthCheckedAt: checkedAt,
        healthError: live.reachable
          ? null
          : (live.error ?? "the router did not answer"),
        ...(live.traffic
          ? {
              lastRxBytes: live.traffic.rxBytes,
              lastTxBytes: live.traffic.txBytes,
            }
          : {}),
      },
    });
  });

  await audit(
    auditContext(session, request),
    live.reachable ? "router.updated" : "router.health_failed",
    "nas_device",
    router.id,
    { after: { reachable: live.reachable, checkedAt: checkedAt.toISOString() } },
  );

  return json({
    ok: live.reachable,
    reachable: live.reachable,
    checkedAt: checkedAt.toISOString(),
    durationMs: live.durationMs,
    summary: live.reachable
      ? `The router answered in ${live.durationMs} ms.`
      : "The router did not answer.",
    detail: live.reachable
      ? [
          live.identity?.model
            ? `It is a ${live.identity.model} on RouterOS ${live.identity.version ?? "of an unknown version"}.`
            : null,
          `${live.leases.length} DHCP lease(s) and ${live.sessions.length} live session(s) were read from it.`,
        ]
          .filter(Boolean)
          .join(" ")
      : (live.error ?? "the router did not answer"),
    identity: live.identity,
    leases: live.leases.length,
    sessions: live.sessions.length,
    traffic: live.traffic
      ? { rxBytes: live.traffic.rxBytes.toString(), txBytes: live.traffic.txBytes.toString() }
      : null,
  });
}

function isPrivateHost(value: string): boolean {
  const host = value.trim().toLowerCase();
  if (host === "localhost") return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (match) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    if (a === 10 || a === 127) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  return host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:");
}

/**
 * RouterOS reports its uptime as "3d4h5m6s". The health row wants
 * seconds, so the string is turned into a number here rather than
 * stored as text.
 */
function parseRouterOsUptime(value: string): number | null {
  const match = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value.trim());
  if (!match) return null;
  const [, d, h, m, s] = match;
  return (
    (Number(d ?? 0) * 86400) +
    (Number(h ?? 0) * 3600) +
    (Number(m ?? 0) * 60) +
    Number(s ?? 0)
  );
}
