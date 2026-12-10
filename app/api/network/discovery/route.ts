import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { expandRange } from "@/lib/network/discover";
import {
  listDiscoveredDevices,
  listSites,
  runDiscovery,
  toDeviceView,
  type DiscoveryScopeKind,
} from "@/lib/network/discovery/engine";
import { expandRange } from "@/lib/network/discover";

export const dynamic = "force-dynamic";

/**
 * The devices the platform found, and the runs that found them.
 *
 * GET returns what has been found, so the console can show a list between
 * runs. POST runs a discovery.
 *
 * WHY THE LIST PERSISTS
 *
 * A sweep that returns its findings and forgets them is a diagnostic, not
 * a workflow. A technician who walks away from a router and comes back
 * later has to be able to adopt the device they found, and the run they
 * found it with has to still be there.
 *
 * The credential is reported as a BOOLEAN. The interface needs to know
 * that a password was offered for a device; it must never be able to
 * read one back.
 */

/** The scopes a discovery may be run for. */
const SCOPES: DiscoveryScopeKind[] = ["seed", "site", "subnet"];

export async function GET(request: Request) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const tenantId = auth.session.tenantId;
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const siteId = url.searchParams.get("siteId");

  const [devices, sites, jobs, collectors, routers] = await Promise.all([
    listDiscoveredDevices(tenantId, {
      ...(status ? { status } : {}),
      ...(siteId ? { siteId } : {}),
    }),
    listSites(tenantId),
    withTenant(tenantId, (tx) =>
      tx.discoveryJob.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          scope: true,
          target: true,
          status: true,
          trigger: true,
          found: true,
          newDevices: true,
          updatedDevices: true,
          collectors: true,
          diagnostics: true,
          error: true,
          durationMs: true,
          startedAt: true,
          finishedAt: true,
          createdAt: true,
        },
      }),
    ),
    withTenant(tenantId, (tx) =>
      tx.siteCollector.findMany({
        where: { tenantId },
        orderBy: { name: "asc" },
        select: {
          id: true,
          siteId: true,
          name: true,
          tokenPrefix: true,
          status: true,
          version: true,
          lastSeenAt: true,
          lastError: true,
          createdAt: true,
        },
      }),
    ),
    // The routers a discovery can start from. A discovery that begins at
    // a router the platform can already log in to finds the whole
    // neighbourhood from there, so this list is the start of the
    // zero-touch flow.
    withTenant(tenantId, (tx) =>
      tx.nasDevice.findMany({
        where: { tenantId, isActive: true },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          nasName: true,
          ipAddress: true,
          siteId: true,
          model: true,
          osVersion: true,
          macAddress: true,
          healthStatus: true,
          // Whether an SNMP community is configured, never the community
          // itself. The community string is a credential.
          snmpCommunity: true,
        },
      }),
    ),
  ]);

  return json({
    devices,
    sites,
    jobs: jobs.map((job) => ({
      ...job,
      diagnostics:
        job.diagnostics && typeof job.diagnostics === "object"
          ? job.diagnostics
          : {},
    })),
    collectors,
    routers: routers.map((router) => ({
      ...router,
      hasSnmpCommunity: Boolean(router.snmpCommunity),
      snmpCommunity: undefined,
    })),
  });
}

export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const tenantId = auth.session.tenantId;

  const contentType = request.headers.get("content-type") ?? "";
  let scope = "";
  let seedDeviceId = "";
  let siteId = "";
  let range = "";
  let snmpCommunity = "";

  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    scope = String(body.scope ?? "seed").trim();
    seedDeviceId = String(body.seedDeviceId ?? body.deviceId ?? "").trim();
    siteId = String(body.siteId ?? "").trim();
    range = String(body.range ?? body.cidr ?? "").trim();
    snmpCommunity = String(body.snmpCommunity ?? "").trim();
  } else {
    const form = await request.formData();
    scope = String(form.get("scope") ?? "seed").trim();
    seedDeviceId = String(form.get("seedDeviceId") ?? "").trim();
    siteId = String(form.get("siteId") ?? "").trim();
    range = String(form.get("range") ?? "").trim();
    snmpCommunity = String(form.get("snmpCommunity") ?? "").trim();
  }

  if (!SCOPES.includes(scope as DiscoveryScopeKind)) {
    return json(
      { error: "the discovery must start at a router, at a site, or on a range" },
      { status: 400 },
    );
  }

  if (scope === "seed" && !seedDeviceId) {
    return json(
      {
        error:
          "which router should the discovery start from? Pick one the platform already manages.",
      },
      { status: 400 },
    );
  }

  if (scope === "site" && !siteId) {
    return json({ error: "which site?" }, { status: 400 });
  }

  if (scope === "subnet") {
    if (!siteId) {
      return json(
        { error: "choose the site where the local collector will run this scan" },
        { status: 400 },
      );
    }
    if (!range) {
      return json({ error: "enter the private network range to scan" }, { status: 400 });
    }

    const expanded = expandRange(range);
    if (!expanded) {
      return json(
        { error: "enter a private IPv4 range no larger than a /24, such as 192.168.50.0/24" },
        { status: 400 },
      );
    }

    const now = new Date();
    const onlineSince = new Date(now.getTime() - 120_000);
    const [site, collector] = await Promise.all([
      withTenant(tenantId, (tx) =>
        tx.site.findFirst({
          where: { id: siteId, tenantId, isActive: true },
          select: { id: true, name: true },
        }),
      ),
      withTenant(tenantId, (tx) =>
        tx.siteCollector.findFirst({
          where: {
            tenantId,
            siteId,
            status: "online",
            lastSeenAt: { gte: onlineSince },
          },
          orderBy: { lastSeenAt: "desc" },
          select: { id: true, name: true, lastSeenAt: true },
        }),
      ),
    ]);

    if (!site) {
      return json({ error: "that site is not active in this organisation" }, { status: 404 });
    }
    if (!collector) {
      return json(
        {
          error: `No site collector is online at ${site.name}. Enrol a collector for this site and run it on a computer connected to that local network. Tenvik's cloud server cannot scan the site's private subnet itself.`,
        },
        { status: 409 },
      );
    }

    const job = await withTenant(tenantId, (tx) =>
      tx.discoveryJob.create({
        data: {
          tenantId,
          siteId,
          scope: "collector",
          target: expanded.range,
          status: "pending",
          trigger: "manual",
          diagnostics: {
            execution: "site_collector",
            collectorId: collector.id,
            collectorName: collector.name,
            queuedAt: now.toISOString(),
            requestedRange: expanded.range,
            requestedHosts: expanded.hosts.length,
          },
        },
        select: { id: true, createdAt: true },
      }),
    );

    return json(
      {
        jobId: job.id,
        status: "pending",
        scope: "subnet",
        target: expanded.range,
        found: 0,
        newDevices: 0,
        updatedDevices: 0,
        durationMs: 0,
        collectors: [{
          source: "site_collector",
          ok: true,
          detail: `Queued on ${collector.name}; waiting for the local agent to poll`,
          error: null,
          observations: 0,
          durationMs: 0,
        }],
        devices: [],
      },
      { status: 202 },
    );
  }

  // A private subnet is reachable from the site LAN, not from a Vercel
  // serverless function. Queue it for a recently seen collector at the
  // selected site; never attempt the sweep from the cloud runtime.
  if (scope === "subnet") {
    if (!siteId) {
      return json(
        { error: "choose the site where this private network is located" },
        { status: 400 },
      );
    }

    const expanded = expandRange(range);
    if (!expanded) {
      return json(
        { error: "enter a valid private range containing no more than 254 hosts" },
        { status: 400 },
      );
    }

    const now = Date.now();
    const collector = await withTenant(tenantId, (tx) =>
      tx.siteCollector.findFirst({
        where: {
          tenantId,
          siteId,
          status: "online",
          lastSeenAt: { gte: new Date(now - 2 * 60 * 1000) },
        },
        orderBy: { lastSeenAt: "desc" },
        select: { id: true, name: true, lastSeenAt: true },
      }),
    );

    if (!collector) {
      return json(
        {
          error:
            "no online discovery collector is connected to this site. Enrol and start a collector on the site's local network, then try again.",
          code: "site_collector_unavailable",
        },
        { status: 409 },
      );
    }

    const job = await withTenant(tenantId, (tx) =>
      tx.discoveryJob.create({
        data: {
          tenantId,
          siteId,
          scope: "collector",
          target: expanded.range,
          status: "pending",
          trigger: "manual",
        },
        select: { id: true, createdAt: true },
      }),
    );

    await audit(
      auditContext(auth.session, request),
      "router.discovery_queued",
      "discovery_job",
      job.id,
      {
        after: {
          scope: "collector",
          target: expanded.range,
          siteId,
          collectorId: collector.id,
        },
      },
    );

    return json(
      {
        jobId: job.id,
        status: "pending",
        scope: "collector",
        target: expanded.range,
        collector: { id: collector.id, name: collector.name },
        message: "Discovery queued for the site's local collector.",
      },
      { status: 202 },
    );
  }

  const result = await runDiscovery({
    tenantId,
    scope: scope as DiscoveryScopeKind,
    ...(seedDeviceId ? { seedDeviceId } : {}),
    ...(siteId ? { siteId } : {}),
    ...(range ? { range } : {}),
    ...(snmpCommunity ? { snmpCommunity } : {}),
    trigger: "manual",
    audit: auditContext(auth.session, request),
  });

  // A discovery that found nothing is not a failed request. The request
  // did what it was asked to do, and the answer is in the body: the
  // diagnostics say which mechanism ran and what it found.
  return json(result, { status: result.status === "failed" ? 422 : 200 });
}

/**
 * Forget a discovered device, or stop offering it.
 *
 * A device the operator has decided not to manage is marked "ignored"
 * rather than deleted, so the platform does not offer it again on the
 * next run. An adopted device is never ignored — it is a managed router.
 */
export async function PATCH(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const tenantId = auth.session.tenantId;

  const contentType = request.headers.get("content-type") ?? "";
  let id = "";
  let action = "ignore";

  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    id = String(body.id ?? body.deviceId ?? "").trim();
    action = String(body.action ?? "ignore").trim();
  } else {
    const form = await request.formData();
    id = String(form.get("id") ?? "").trim();
    action = String(form.get("action") ?? "ignore").trim();
  }

  if (!id) {
    return json({ error: "which device?" }, { status: 400 });
  }

  const device = await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.findFirst({
      where: { id, tenantId },
      select: { id: true, adoptedNasDeviceId: true },
    }),
  );

  if (!device) {
    return json({ error: "that device is not in the discovery list" }, { status: 404 });
  }

  if (device.adoptedNasDeviceId) {
    return json(
      { error: "that device has already been adopted — it is a managed router" },
      { status: 409 },
    );
  }

  if (action === "delete") {
    await withTenant(tenantId, (tx) =>
      tx.discoveredDevice.delete({ where: { id } }),
    );
    return json({ deleted: true });
  }

  const updated = await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.update({
      where: { id },
      data: {
        status: "ignored",
        statusReason: "the operator has decided this device is not managed",
      },
    }),
  );

  return json({ device: toDeviceView(updated) });
}
