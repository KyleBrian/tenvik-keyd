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

export const dynamic = "force-dynamic";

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
      select: { id: true, name: true, lastRxBytes: true, lastTxBytes: true },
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
  const remote = await readRouterResourcesThroughConnector({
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
