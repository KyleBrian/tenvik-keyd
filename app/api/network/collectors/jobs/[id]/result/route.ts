import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { withTenant } from "@/lib/db";
import { audit, systemContext } from "@/lib/audit";
import {
  authenticateCollector,
  recordCollectorSeen,
  type CollectorRecord,
  type CollectorReport,
} from "@/lib/network/discovery/collector";
import {
  mergeObservations,
  normaliseIp,
  normaliseMac,
  type DeviceObservation,
  type DeviceType,
} from "@/lib/network/discovery/identity";
import { persistDiscoveredDevices } from "@/lib/network/discovery/engine";

export const dynamic = "force-dynamic";

/**
 * A collector's report.
 *
 * The collector did the sweep, on the operator's own network, where the
 * platform could not reach. It posts what it found, and the platform
 * stores it in exactly the same way it stores its own findings — so the
 * operator sees ONE list of devices, not two.
 *
 * WHAT A COLLECTOR IS ALLOWED TO REPORT
 *
 * Devices for its own site. The site comes from the collector's own
 * record, never from the request body, so a collector cannot report
 * devices into another site — and it cannot reach another operator's
 * console at all.
 *
 * The report is a SIGHTING, not a command. Nothing in it causes a
 * configuration to be written to a router, and nothing in it adopts
 * anything. Adoption is still a separate, explicit act by a person.
 */

/** The most devices one report may carry. */
const MAX_REPORTED_DEVICES = 500;

/**
 * The device types the platform knows.
 *
 * A collector is a program on somebody's site and it reports what it
 * found. If it reports a device type the platform does not recognise, the
 * type is dropped rather than stored — an unknown label would end up in
 * the console's filter list and mean nothing.
 */
const DEVICE_TYPES = [
  "router",
  "switch",
  "access_point",
  "phone",
  "computer",
  "printer",
  "camera",
  "nas",
  "unknown",
] as const;

function toDeviceType(value: unknown): DeviceType | null {
  if (typeof value !== "string") return null;
  return (DEVICE_TYPES as readonly string[]).includes(value)
    ? (value as DeviceType)
    : null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : "";

  if (!token) {
    return NextResponse.json(
      { error: "a collector token is required" },
      { status: 401 },
    );
  }

  const collector = await authenticateCollector(token);

  if (!collector) {
    return NextResponse.json(
      { error: "that collector token is not valid" },
      { status: 401 },
    );
  }

  const { id } = await context.params;

  const version = request.headers.get("x-collector-version");
  await recordCollectorSeen(collector, version);

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  // The job must exist, and it must belong to this collector's operator
  // and this collector's site. A collector cannot post a result to
  // somebody else's run.
  const job = await withTenant(collector.tenantId, (tx) =>
    tx.discoveryJob.findFirst({
      where: {
        id,
        tenantId: collector.tenantId,
        siteId: collector.siteId,
      },
      select: { id: true, status: true, scope: true, target: true, startedAt: true },
    }),
  );

  if (!job) {
    return NextResponse.json(
      { error: "that job is not one of yours" },
      { status: 404 },
    );
  }
  if (job.status !== "running") {
    return json({ error: "that collector job is no longer awaiting a result" }, { status: 409 });
  }
  if (job.scope === "router_check") {
    return recordCollectorRouterCheck(collector, job, body);
  }
  if (job.scope !== "collector") {
    return NextResponse.json(
      { error: "that discovery job is not one of yours" },
      { status: 404 },
    );
  }

  const reports = Array.isArray(body.devices) ? body.devices : [];
  if (reports.length > MAX_REPORTED_DEVICES) {
    return json(
      { error: `a report may carry at most ${MAX_REPORTED_DEVICES} devices` },
      { status: 400 },
    );
  }

  const claimed = await withTenant(collector.tenantId, (tx) =>
    tx.discoveryJob.updateMany({
      where: {
        id: job.id,
        tenantId: collector.tenantId,
        siteId: collector.siteId,
        scope: "collector",
        status: "running",
      },
      data: { status: "processing" },
    }),
  );
  if (claimed.count !== 1) {
    return json({ error: "that collector job result has already been received" }, { status: 409 });
  }

  try {
    const durationMs = job.startedAt
      ? Math.max(0, Date.now() - job.startedAt.getTime())
      : 0;
    const collectorError =
      typeof body.error === "string" && body.error.length > 0
        ? body.error
        : null;

    const observations: DeviceObservation[] = [];

    for (const raw of reports) {
      const report = raw as CollectorReport;
      if (!report || typeof report !== "object") continue;

      const ipAddress = normaliseIp(report.ipAddress ?? null);
      const macAddress = normaliseMac(report.macAddress ?? null);
      const hostname =
        typeof report.hostname === "string" && report.hostname.trim().length > 0
          ? report.hostname.trim()
          : null;

      // A sighting with no identifier at all is not a device. One with only
      // a hostname is, and it is kept — the collector may have seen a
      // device it could not address.
      if (!ipAddress && !macAddress && !hostname) continue;

      const openPorts = Array.isArray(report.openPorts)
        ? report.openPorts.filter(
            (port): port is number =>
              typeof port === "number" && Number.isInteger(port) && port > 0,
          )
        : [];

      observations.push({
        ipAddress,
        macAddress,
        hostname,
        manufacturer: report.manufacturer ?? null,
        model: report.model ?? null,
        osVersion: report.osVersion ?? null,
        deviceType: toDeviceType(report.deviceType),
        source: "collector",
        openPorts,
        capabilities: Array.isArray(report.capabilities)
          ? (report.capabilities as DeviceObservation["capabilities"])
          : [],
        metadata: {
          ...(report.metadata ?? {}),
          reportedBy: collector.name,
          collectorId: collector.id,
        },
      });
    }

    const merged = mergeObservations(observations);

    const persisted = await persistDiscoveredDevices(collector.tenantId, merged, {
      siteId: collector.siteId,
    });

    // The same entry the platform's own discovery writes, so a sweep that
    // ran at a branch office is in the audit trail in the same place, in
    // the same shape, as a sweep the platform ran itself.
    //
    // The collector is not an actor — it is a device at a site reporting
    // what it saw — so the entry is recorded against the system rather
    // than against a person, with the collector named in the payload.
    await audit(
      systemContext(collector.tenantId),
      "router.discovered",
      "discovery_job",
      job.id,
      {
        after: {
          scope: "collector",
          target: collector.id,
          trigger: "collector",
          found: merged.length,
          newDevices: persisted.newDevices,
          updatedDevices: persisted.updatedDevices,
          collectors: [
            {
              source: "collector",
              ok: !collectorError,
              observations: merged.length,
              error: collectorError ?? null,
            },
          ],
        },
      },
    );

    await withTenant(collector.tenantId, (tx) =>
      tx.discoveryJob.updateMany({
        where: { id: job.id, tenantId: collector.tenantId, status: "processing" },
        data: {
          status: collectorError ? "partial" : "completed",
          found: merged.length,
          newDevices: persisted.newDevices,
          updatedDevices: persisted.updatedDevices,
          collectors: ["collector"],
          diagnostics: {
            collectors: [
              {
                source: "collector",
                ok: !collectorError,
                detail: collectorError
                  ? `the collector reported a problem: ${collectorError}`
                  : `the collector reported ${merged.length} device(s) from ${collector.name}`,
                error: collectorError,
                observations: merged.length,
                durationMs,
              },
            ],
          } as object,
          error: collectorError,
          durationMs,
          finishedAt: new Date(),
        },
      }),
    );

    return json({
      ok: true,
      received: reports.length,
      found: merged.length,
      newDevices: persisted.newDevices,
      updatedDevices: persisted.updatedDevices,
    });
  } catch {
    await withTenant(collector.tenantId, (tx) =>
      tx.discoveryJob.updateMany({
        where: {
          id: job.id,
          tenantId: collector.tenantId,
          scope: "collector",
          status: "processing",
        },
        data: {
          status: "failed",
          error: "the collector result could not be processed",
          durationMs: job.startedAt ? Math.max(0, Date.now() - job.startedAt.getTime()) : 0,
          finishedAt: new Date(),
        },
      }),
    );
    return json({ error: "collector_result_processing_failed" }, { status: 500 });
  }
}

function byteCount(value: unknown): bigint {
  if (typeof value !== "string" && typeof value !== "number") return 0n;
  try {
    const parsed = BigInt(value);
    return parsed >= 0n ? parsed : 0n;
  } catch {
    return 0n;
  }
}

/**
 * A collector finished a read-only router check on the site LAN.
 *
 * The health row and the current router state are written the same way a
 * platform-run check writes them, so the screen cannot tell which path ran.
 */
async function recordCollectorRouterCheck(
  collector: CollectorRecord,
  job: { id: string; target: string | null; startedAt: Date | null },
  body: Record<string, unknown>,
) {
  if (!job.target) {
    await withTenant(collector.tenantId, (tx) =>
      tx.discoveryJob.updateMany({
        where: { id: job.id, tenantId: collector.tenantId, status: "running" },
        data: {
          status: "failed",
          error: "the router check job has no router",
          finishedAt: new Date(),
        },
      }),
    );
    return json({ error: "the router check job has no router" }, { status: 400 });
  }

  const reachable = body.reachable === true;
  const failure =
    typeof body.error === "string" && body.error.trim().length > 0
      ? body.error.trim().slice(0, 500)
      : null;
  const version =
    typeof body.version === "string" && body.version.trim().length > 0
      ? body.version.trim().slice(0, 120)
      : null;
  const model =
    typeof body.model === "string" && body.model.trim().length > 0
      ? body.model.trim().slice(0, 120)
      : null;
  const uptimeSeconds =
    typeof body.uptimeSeconds === "number" && Number.isFinite(body.uptimeSeconds)
      ? Math.max(0, Math.trunc(body.uptimeSeconds))
      : null;
  const rxBytes = byteCount(body.rxBytes);
  const txBytes = byteCount(body.txBytes);
  const leases =
    typeof body.leases === "number" && Number.isInteger(body.leases) && body.leases >= 0
      ? body.leases
      : 0;
  const sessions =
    typeof body.sessions === "number" && Number.isInteger(body.sessions) && body.sessions >= 0
      ? body.sessions
      : 0;
  const checkedAt = new Date();
  const durationMs = job.startedAt
    ? Math.max(0, checkedAt.getTime() - job.startedAt.getTime())
    : 0;

  const outcome = await withTenant(collector.tenantId, async (tx) => {
    const router = await tx.nasDevice.findFirst({
      where: {
        id: job.target!,
        tenantId: collector.tenantId,
        siteId: collector.siteId,
      },
      select: { id: true },
    });
    if (!router) return "missing" as const;

    const claimed = await tx.discoveryJob.updateMany({
      where: { id: job.id, tenantId: collector.tenantId, status: "running" },
      data: {
        status: "completed",
        found: reachable ? 1 : 0,
        error: reachable ? null : (failure ?? "the router did not answer"),
        diagnostics: {
          reachable,
          error: failure,
          version,
          model,
          uptimeSeconds,
          leases,
          sessions,
          collector: collector.name,
        } as object,
        durationMs,
        finishedAt: checkedAt,
      },
    });
    if (claimed.count !== 1) return "claimed" as const;

    try {
      await tx.routerHealth.create({
        data: {
          tenantId: collector.tenantId,
          nasDeviceId: router.id,
          ok: reachable,
          version,
          uptimeSeconds,
          rxBytes,
          txBytes,
          error: reachable ? null : (failure ?? "the router did not answer"),
          checkedAt,
        },
      });
    } catch {
      // Health history is best-effort; the router row below is the state.
    }

    await tx.nasDevice.update({
      where: { id: router.id },
      data: {
        healthStatus: reachable ? "online" : "offline",
        healthCheckedAt: checkedAt,
        healthError: reachable ? null : (failure ?? "the router did not answer"),
        ...(version ? { osVersion: version } : {}),
        ...(model ? { model } : {}),
        ...(reachable ? { lastRxBytes: rxBytes, lastTxBytes: txBytes } : {}),
      },
    });
    return router.id;
  });

  if (outcome === "missing") {
    return json(
      { error: "the router for this check is not registered at the collector's site" },
      { status: 404 },
    );
  }
  if (outcome === "claimed") {
    return json({ error: "that collector job result has already been received" }, { status: 409 });
  }

  await audit(
    systemContext(collector.tenantId),
    reachable ? "router.updated" : "router.health_failed",
    "nas_device",
    outcome,
    {
      after: {
        reachable,
        transport: "site_collector",
        collector: collector.name,
        checkedAt: checkedAt.toISOString(),
      },
    },
  );

  return json({ ok: true, reachable, leases, sessions });
}
