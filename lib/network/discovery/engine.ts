/**
 * Running a discovery.
 *
 * WHAT A DISCOVERY IS
 *
 * One attempt to find out what is on the operator's network, and one
 * record of what it found.
 *
 * THE ORDER THE MECHANISMS RUN IN
 *
 *   1. The router's own neighbour table.  — cheapest, richest, needs a
 *      credential the platform already has.
 *   2. The router's DHCP lease table.     — free, on the same connection.
 *   3. The router's ARP table.            — free, on the same connection.
 *   4. LLDP and CDP over SNMP.            — a different protocol, and the
 *      only one that sees non-MikroTik equipment properly.
 *   5. A sweep of a range.                — the slowest, and only when
 *      there is no seed router to start from.
 *
 * The first three cost one authenticated connection. That is the whole
 * trick: the platform needs ONE router it can already log in to, and
 * everything else is read off that connection.
 *
 * WHAT A DISCOVERY DOES NOT DO
 *
 * It does not write to any router. It does not change a router's
 * configuration. It does not adopt anything. It finds, it records, and it
 * explains — and adoption is a separate, explicit act.
 *
 * WHY A FAILED RUN IS STILL A RECORD
 *
 * "Nothing was found" and "the router refused the login" are different
 * answers, and a technician who is told only "nothing found" will go and
 * look for a network that is not there. So the run is written down with
 * its diagnostics whatever happened, and the diagnostics say which
 * mechanism failed and why.
 */

import { withTenant } from "@/lib/db";
import { audit as writeAudit, type AuditContext } from "@/lib/audit";
import { RouterOsClient } from "../routeros";
import { resolveRouter } from "../router-target";
import {
  collectArpTable,
  collectCdpNeighbors,
  collectDhcpLeases,
  collectLldpNeighbors,
  collectRouterInterfaces,
  collectRouterNeighbors,
  collectSubnetSweep,
  type CollectorOutcome,
} from "./collectors";
import {
  mergeObservations,
  normaliseIp,
  normaliseMac,
  type DeviceObservation,
  type MergedDevice,
} from "./identity";
import { expandRange } from "../discover";
import { staleDiscoveryScopeWhere } from "./staleness";

/** What a discovery run is aimed at. */
export type DiscoveryScopeKind = "seed" | "site" | "subnet";

export interface DiscoveryRequest {
  tenantId: string;
  scope: DiscoveryScopeKind;
  /** The router to start from, for the "seed" scope. */
  seedDeviceId?: string;
  /** The site to sweep, for the "site" scope. */
  siteId?: string;
  /** The range to sweep, for the "subnet" scope. */
  range?: string;
  /** The SNMP community, when the operator has one. */
  snmpCommunity?: string | null;
  /** manual | schedule | collector */
  trigger?: "manual" | "schedule" | "collector";
  /**
   * Who to record the run against.
   *
   * A run started by a person is recorded against that person. A run
   * started by the scheduler or by a collector is recorded as the system,
   * because "the operator swept the network" and "the sweep ran on its
   * own" are different facts.
   */
  audit?: AuditContext | null;
}

/** A device, as the API returns it. */
export interface DiscoveredDeviceView {
  id: string;
  identityKey: string;
  ipAddress: string | null;
  macAddress: string | null;
  hostname: string | null;
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
  serialNumber: string | null;
  deviceType: string;
  vendor: string | null;
  discoverySource: string;
  discoverySources: string[];
  apiPort: number | null;
  apiProtocol: string | null;
  webPort: number | null;
  sshPort: number | null;
  openPorts: number[];
  capabilities: string[];
  status: string;
  statusReason: string | null;
  siteId: string | null;
  adoptedNasDeviceId: string | null;
  adoptedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  lastProbedAt: string | null;
  metadata: Record<string, unknown>;
  hasCredentials: boolean;
}

export interface DiscoveryRunResult {
  jobId: string;
  status: "completed" | "partial" | "failed";
  scope: DiscoveryScopeKind;
  target: string | null;
  found: number;
  newDevices: number;
  updatedDevices: number;
  durationMs: number;
  collectors: Array<{
    source: string;
    ok: boolean;
    detail: string;
    error: string | null;
    observations: number;
    durationMs: number;
  }>;
  devices: DiscoveredDeviceView[];
}

/**
 * The devices a discovery found, as the API returns them.
 *
 * The credential is reported as a BOOLEAN. "a password was offered for
 * this device" is something the interface needs to know; "the password
 * was ..." is something it must never be able to know.
 */
export function toDeviceView(row: {
  id: string;
  identityKey: string;
  ipAddress: string | null;
  macAddress: string | null;
  hostname: string | null;
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
  serialNumber: string | null;
  deviceType: string;
  vendor: string | null;
  discoverySource: string;
  discoverySources: string[];
  apiPort: number | null;
  apiProtocol: string | null;
  webPort: number | null;
  sshPort: number | null;
  openPorts: number[];
  capabilities: string[];
  status: string;
  statusReason: string | null;
  siteId: string | null;
  adoptedNasDeviceId: string | null;
  adoptedAt: Date | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  lastProbedAt: Date | null;
  metadata: unknown;
  credentialPassword: string | null;
}): DiscoveredDeviceView {
  return {
    id: row.id,
    identityKey: row.identityKey,
    ipAddress: row.ipAddress,
    macAddress: row.macAddress,
    hostname: row.hostname,
    manufacturer: row.manufacturer,
    model: row.model,
    osVersion: row.osVersion,
    serialNumber: row.serialNumber,
    deviceType: row.deviceType,
    vendor: row.vendor,
    discoverySource: row.discoverySource,
    discoverySources: row.discoverySources,
    apiPort: row.apiPort,
    apiProtocol: row.apiProtocol,
    webPort: row.webPort,
    sshPort: row.sshPort,
    openPorts: row.openPorts,
    capabilities: row.capabilities,
    status: row.status,
    statusReason: row.statusReason,
    siteId: row.siteId,
    adoptedNasDeviceId: row.adoptedNasDeviceId,
    adoptedAt: row.adoptedAt ? row.adoptedAt.toISOString() : null,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    lastProbedAt: row.lastProbedAt ? row.lastProbedAt.toISOString() : null,
    metadata:
      row.metadata && typeof row.metadata === "object"
        ? (row.metadata as Record<string, unknown>)
        : {},
    hasCredentials: Boolean(row.credentialPassword),
  };
}

/**
 * The routers a discovery can start from.
 *
 * For the "seed" scope it is one router. For the "site" scope it is
 * every router registered at that site, because a site usually has more
 * than one and each of them sees a different part of the neighbourhood.
 *
 * The site comes back with them, because the site of a device found
 * through a router IS that router's site. That is the whole reason the
 * discovery starts from a router rather than from a subnet: the platform
 * already knows where the router is, and therefore where its neighbours
 * are.
 */
async function seedRoutersFor(
  tenantId: string,
  request: DiscoveryRequest,
): Promise<Array<{ id: string; siteId: string | null }>> {
  if (request.scope === "seed") {
    if (!request.seedDeviceId) return [];
    const router = await withTenant(tenantId, (tx) =>
      tx.nasDevice.findFirst({
        where: { id: request.seedDeviceId, tenantId },
        select: { id: true, siteId: true },
      }),
    );
    return router ? [{ id: router.id, siteId: router.siteId }] : [];
  }

  if (request.scope === "site") {
    if (!request.siteId) return [];
    const routers = await withTenant(tenantId, (tx) =>
      tx.nasDevice.findMany({
        where: { tenantId, siteId: request.siteId, isActive: true },
        select: { id: true, siteId: true },
      }),
    );
    return routers.map((r) => ({ id: r.id, siteId: r.siteId }));
  }

  return [];
}

/**
 * Run the mechanisms against one router.
 *
 * Everything that can be read on the existing RouterOS connection is read
 * on it — the neighbour table, the DHCP table, the ARP table and the
 * router's own interfaces. They are four reads on a connection that is
 * already open, which is why they cost almost nothing.
 */
async function collectFromRouter(options: {
  tenantId: string;
  nasDeviceId: string;
  snmpCommunity: string | null;
}): Promise<CollectorOutcome[]> {
  const started = Date.now();
  const outcomes: CollectorOutcome[] = [];

  const resolved = await resolveRouter(options.tenantId, options.nasDeviceId);

  if (!resolved.ok) {
    // The seed router could not be reached or had no credentials. That is
    // the single most useful thing to tell the operator, so it is
    // reported as a collector failure with the reason attached.
    outcomes.push({
      source: "mndp",
      ok: false,
      observations: [],
      detail: `the seed router could not be used: ${resolved.error}`,
      error: resolved.error,
      durationMs: Date.now() - started,
    });
    return outcomes;
  }

  const router = resolved.router;
  const client = new RouterOsClient({
    host: router.host,
    port: 8728,
    username: router.username,
    password: router.password,
    timeoutMs: 8000,
  });

  try {
    await client.login();
  } catch (err) {
    client.close();
    const message = err instanceof Error ? err.message : String(err);
    outcomes.push({
      source: "mndp",
      ok: false,
      observations: [],
      detail: `the platform could not log in to ${router.host}: ${message}`,
      error: message,
      durationMs: Date.now() - started,
    });
    return outcomes;
  }

  try {
    const [neighbors, leases, arp, interfaces] = await Promise.all([
      collectRouterNeighbors(client),
      collectDhcpLeases(client),
      collectArpTable(client),
      collectRouterInterfaces(client),
    ]);

    outcomes.push(neighbors, leases, arp, interfaces);

    // SNMP is a different protocol on a different port, so it is a
    // separate attempt. It runs against the router itself here, because
    // a MikroTik with the SNMP service enabled answers for its own
    // neighbours — including the LLDP and CDP ones the neighbour table
    // already gave us, which is a useful cross-check.
    if (options.snmpCommunity) {
      const [lldp, cdp] = await Promise.all([
        collectLldpNeighbors({
          host: router.host,
          community: options.snmpCommunity,
        }),
        collectCdpNeighbors({
          host: router.host,
          community: options.snmpCommunity,
        }),
      ]);
      outcomes.push(lldp, cdp);
    }
  } finally {
    client.close();
  }

  return outcomes;
}

/**
 * Find the managed router a discovered device is already registered as.
 *
 * This is the deduplication that matters. A device that has already been
 * adopted must not become a second row, and it must not be offered for
 * adoption again.
 *
 * The MAC address is matched first, because it survives a re-addressing.
 * The address is matched second. The nas name is matched last.
 */
async function findExistingRouter(
  tenantId: string,
  device: MergedDevice,
): Promise<{ id: string; matchedBy: string } | null> {
  return withTenant(tenantId, async (tx) => {
    if (device.macAddress) {
      const byMac = await tx.nasDevice.findFirst({
        where: { tenantId, macAddress: device.macAddress },
        select: { id: true },
      });
      if (byMac) return { id: byMac.id, matchedBy: "mac" };
    }

    if (device.ipAddress) {
      const byIp = await tx.nasDevice.findFirst({
        where: { tenantId, ipAddress: device.ipAddress },
        select: { id: true },
      });
      if (byIp) return { id: byIp.id, matchedBy: "ip" };
    }

    if (device.ipAddress) {
      const byName = await tx.nasDevice.findFirst({
        where: { tenantId, nasName: device.ipAddress },
        select: { id: true },
      });
      if (byName) return { id: byName.id, matchedBy: "nasName" };
    }

    return null;
  });
}

/**
 * Is this device something the platform can actually manage?
 *
 * "Unsupported" is a real answer and it is worth saying. A device that
 * answers with a web interface but no API and no MikroTik identity cannot
 * be adopted, and telling the technician that now — rather than after
 * they have typed a password into a form that was never going to work —
 * is the difference between a good tool and a frustrating one.
 */
function managementVerdict(
  device: MergedDevice,
): { status: string; reason: string | null } {
  const manageable =
    device.capabilities.includes("api") ||
    device.capabilities.includes("api-ssl");

  if (manageable) {
    return { status: "discovered", reason: null };
  }

  const looksMikrotik =
    device.manufacturer?.toLowerCase().includes("mikrotik") === true ||
    /mikrotik|routerboard|hap |crc|ccr|rb\d/i.test(
      `${device.model ?? ""} ${device.hostname ?? ""}`,
    );

  if (looksMikrotik) {
    return {
      status: "discovered",
      reason:
        "this looks like a MikroTik, but its RouterOS API did not answer — it may be firewalled, or the API service may be off",
    };
  }

  return {
    status: "unsupported",
    reason:
      device.capabilities.includes("none")
        ? "no management service answered on this device, so the platform cannot manage it"
        : "this device does not speak the RouterOS API, so the platform cannot manage it",
  };
}

/**
 * Write the merged devices down.
 *
 * This is the one place a discovered device is created or updated, and it
 * is shared by the platform-run discovery and by the collector's report,
 * so a device found by a collector at a site the platform cannot reach is
 * stored in exactly the same way as one found by the platform itself.
 *
 * The matching against the managed routers happens here, which is what
 * makes the deduplication the same rule everywhere: a device that is
 * already a managed router is linked to it and marked as adopted, rather
 * than being offered for adoption a second time.
 */
export async function persistDiscoveredDevices(
  tenantId: string,
  merged: MergedDevice[],
  options: { siteId?: string | null } = {},
): Promise<{ ids: string[]; newDevices: number; updatedDevices: number }> {
  const inferredSiteId = options.siteId ?? null;

  const ids: string[] = [];
  let newDevices = 0;
  let updatedDevices = 0;

  for (const device of merged) {
    const existingRouter = await findExistingRouter(tenantId, device);
    const verdict = managementVerdict(device);

    const status = existingRouter ? "adopted" : verdict.status;
    const reason = existingRouter
      ? "already registered as a managed router"
      : verdict.reason;

    const metadata = device.metadata as Record<string, unknown>;

    const saved = await withTenant(tenantId, async (tx) => {
      const existing = await tx.discoveredDevice.findUnique({
        where: {
          tenantId_identityKey: {
            tenantId,
            identityKey: device.identityKey,
          },
        },
        select: { id: true, siteId: true, identityKey: true },
      });

      const data = {
        ipAddress: device.ipAddress,
        macAddress: device.macAddress,
        hostname: device.hostname,
        manufacturer: device.manufacturer,
        model: device.model,
        osVersion: device.osVersion,
        serialNumber: device.serialNumber,
        deviceType: device.deviceType,
        vendor: device.vendor,
        discoverySources: device.sources,
        apiPort: device.apiPort,
        apiProtocol: device.apiProtocol,
        webPort: device.webPort,
        sshPort: device.sshPort,
        openPorts: device.openPorts,
        capabilities: device.capabilities,
        status,
        statusReason: reason,
        adoptedNasDeviceId: existingRouter?.id ?? null,
        lastSeenAt: new Date(),
        metadata: metadata as object,
      };

      // THE IDENTITY KEY CAN CHANGE, AND THAT MUST NOT CREATE A SECOND ROW.
      //
      // A device seen for the first time with only an address is keyed on
      // that address. The same device seen later with a MAC address is
      // keyed on the MAC. Without this second lookup the two sightings
      // would be two rows, and the technician would be offered the same
      // box for adoption twice.
      //
      // Two ways to find the earlier row, and the rules for both are the
      // same as the ones the merge uses:
      //
      //   BY MAC ADDRESS. The strong signal. Two sightings with the same
      //   MAC address are the same hardware, whatever they were keyed on.
      //
      //   BY ADDRESS, BUT ONLY WHEN THE EARLIER ROW HAS NO MAC. A row
      //   that has no MAC was identified by its address alone, and it is
      //   being upgraded. A row that HAS a MAC is a different device that
      //   happened to be given the same address later, and merging those
      //   would file two boxes under one record.
      let target = existing;

      if (!target && device.macAddress) {
        target = await tx.discoveredDevice.findFirst({
          where: { tenantId, macAddress: device.macAddress },
          select: { id: true, siteId: true, identityKey: true },
        });
      }

      if (!target && device.ipAddress) {
        target = await tx.discoveredDevice.findFirst({
          where: { tenantId, ipAddress: device.ipAddress, macAddress: null },
          select: { id: true, siteId: true, identityKey: true },
        });
      }

      if (target) {
        const existingSiteId = target.siteId;

        // The key is upgraded when the device has been seen with a MAC
        // address, because that is the identifier that survives a
        // re-addressing.
        const rekey =
          target.identityKey !== device.identityKey && device.macAddress
            ? { identityKey: device.identityKey }
            : {};

        await tx.discoveredDevice.update({
          where: { id: target.id },
          data: {
            ...data,
            ...rekey,
            // A device that was found without a site and is now found
            // through a router at a site belongs to that site. The site
            // is never taken away from a device that already had one.
            ...(inferredSiteId && !existingSiteId
              ? { siteId: inferredSiteId }
              : {}),
            ...(existingRouter ? { adoptedAt: new Date() } : {}),
          },
        });
        return { id: target.id, isNew: false };
      }

      const created = await tx.discoveredDevice.create({
        data: {
          tenantId,
          identityKey: device.identityKey,
          siteId: inferredSiteId,
          discoverySource: device.sources[0] ?? "scan",
          firstSeenAt: new Date(),
          ...data,
        },
        select: { id: true },
      });
      return { id: created.id, isNew: true };
    });

    if (saved.isNew) newDevices += 1;
    else updatedDevices += 1;
    ids.push(saved.id);
  }

  return { ids, newDevices, updatedDevices };
}

/**
 * Run a discovery and write down what it found.
 *
 * The run is recorded whatever happens. A failed run with a clear reason
 * is more useful than no run at all.
 */
export async function runDiscovery(
  request: DiscoveryRequest,
): Promise<DiscoveryRunResult> {
  const startedAt = Date.now();
  const { tenantId } = request;

  // The job row is created first, so a run that crashes halfway still
  // leaves a record that something was attempted.
  const job = await withTenant(tenantId, (tx) =>
    tx.discoveryJob.create({
      data: {
        tenantId,
        siteId: request.siteId ?? null,
        scope: request.scope,
        target:
          request.scope === "subnet"
            ? (request.range ?? null)
            : request.scope === "seed"
              ? (request.seedDeviceId ?? null)
              : (request.siteId ?? null),
        status: "running",
        trigger: request.trigger ?? "manual",
        startedAt: new Date(),
      },
      select: { id: true },
    }),
  );

  const outcomes: CollectorOutcome[] = [];
  let subnetHosts: string[] = [];

  // The site the found devices belong to. A device seen in the neighbour
  // table of a router at Westlands is at Westlands, and inheriting it
  // here is what makes the site association automatic rather than
  // another thing for the technician to do.
  let inferredSiteId: string | null = request.siteId ?? null;

  try {
    if (request.scope === "subnet") {
      // A sweep range is checked before anything is touched. A range that
      // is not on the operator's own network is not ours to sweep.
      const expanded = request.range ? expandRange(request.range) : null;
      if (!expanded) {
        throw new Error(
          "give a range on your own network, like 192.168.1.0/24 — addresses outside the private ranges are not scanned",
        );
      }
      subnetHosts = expanded.hosts;
      outcomes.push(await collectSubnetSweep({ range: expanded.range }));
    } else {
      const seeds = await seedRoutersFor(tenantId, request);
      if (seeds.length === 0) {
        throw new Error(
          request.scope === "site"
            ? "that site has no registered routers to discover from — register one first, or sweep a range"
            : "which router should the discovery start from?",
        );
      }

      for (const seed of seeds) {
        const seedOutcomes = await collectFromRouter({
          tenantId,
          nasDeviceId: seed.id,
          snmpCommunity: request.snmpCommunity ?? null,
        });
        outcomes.push(...seedOutcomes);
      }

      // The site the devices belong to is the site of the router they
      // were found through. A sweep of a range has no such anchor, so its
      // devices are left unattached until somebody says where they are.
      inferredSiteId =
        request.siteId ?? seeds.find((seed) => seed.siteId)?.siteId ?? null;
    }

    // Every sighting, from every mechanism, folded into one list.
    const observations: DeviceObservation[] = outcomes.flatMap(
      (outcome) => outcome.observations,
    );

    const merged = mergeObservations(observations);

    const persisted = await persistDiscoveredDevices(tenantId, merged, {
      siteId: inferredSiteId,
    });

    const { newDevices, updatedDevices } = persisted;
    const touched = persisted.ids;

    // One entry for the run, not one per device.
    //
    // A sweep of a /24 finds a hundred and something devices, and a
    // hundred audit rows saying "found a device" would bury the entries
    // that matter. What is worth recording is the run itself: what was
    // asked for, what was reached, what came back.
    if (request.audit) {
      await writeAudit(
        request.audit,
        "router.discovered",
        "discovery_job",
        job.id,
        {
          after: {
            scope: request.scope,
            target:
              request.scope === "seed"
                ? request.seedDeviceId
                : request.scope === "site"
                  ? request.siteId
                  : request.range,
            trigger: request.trigger ?? "manual",
            found: merged.length,
            newDevices,
            updatedDevices,
            collectors: outcomes.map((o) => ({
              source: o.source,
              ok: o.ok,
              observations: o.observations.length,
              error: o.error ?? null,
            })),
          },
        },
      );
    }

    // Only reconcile stale devices when the run covered a complete scope.
    // A seed-router run is intentionally excluded: it sees one router's
    // neighbourhood, not every device at the site. A failed collector also
    // makes the inventory incomplete, so it must not mark anything offline.
    const staleScope = staleDiscoveryScopeWhere(
      request.scope,
      inferredSiteId,
      subnetHosts,
    );
    const collectorsComplete =
      outcomes.length > 0 && outcomes.every((outcome) => outcome.ok);

    if (staleScope && collectorsComplete) {
      await withTenant(tenantId, (tx) =>
        tx.discoveredDevice.updateMany({
          where: {
            tenantId,
            ...staleScope,
            ...(touched.length > 0 ? { id: { notIn: touched } } : {}),
            status: { in: ["discovered", "unsupported"] },
          },
          data: {
            status: "unreachable",
            statusReason:
              "the device was not seen in the latest complete discovery of this network scope",
          },
        }),
      );
    }

    const failedCollectors = outcomes.filter((o) => !o.ok);
    const status: DiscoveryRunResult["status"] =
      outcomes.length === 0
        ? "failed"
        : failedCollectors.length === outcomes.length
          ? "failed"
          : failedCollectors.length > 0
            ? "partial"
            : "completed";

    const durationMs = Date.now() - startedAt;

    await withTenant(tenantId, (tx) =>
      tx.discoveryJob.update({
        where: { id: job.id },
        data: {
          status,
          found: merged.length,
          newDevices,
          updatedDevices,
          collectors: [...new Set(outcomes.map((o) => o.source))],
          diagnostics: {
            collectors: outcomes.map((o) => ({
              source: o.source,
              ok: o.ok,
              detail: o.detail,
              error: o.error,
              observations: o.observations.length,
              durationMs: o.durationMs,
            })),
          } as object,
          durationMs,
          finishedAt: new Date(),
          error:
            status === "failed"
              ? (outcomes[0]?.error ?? "no mechanism returned anything")
              : null,
        },
      }),
    );

    const devices = await withTenant(tenantId, (tx) =>
      tx.discoveredDevice.findMany({
        where: { tenantId, id: { in: touched } },
        orderBy: [{ status: "asc" }, { identityKey: "asc" }],
      }),
    );

    return {
      jobId: job.id,
      status,
      scope: request.scope,
      target:
        request.scope === "subnet"
          ? (request.range ?? null)
          : request.scope === "seed"
            ? (request.seedDeviceId ?? null)
            : (request.siteId ?? null),
      found: merged.length,
      newDevices,
      updatedDevices,
      durationMs,
      collectors: outcomes.map((o) => ({
        source: o.source,
        ok: o.ok,
        detail: o.detail,
        error: o.error,
        observations: o.observations.length,
        durationMs: o.durationMs,
      })),
      devices: devices.map(toDeviceView),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startedAt;

    await withTenant(tenantId, (tx) =>
      tx.discoveryJob.update({
        where: { id: job.id },
        data: {
          status: "failed",
          error: message,
          durationMs,
          finishedAt: new Date(),
          diagnostics: {
            collectors: outcomes.map((o) => ({
              source: o.source,
              ok: o.ok,
              detail: o.detail,
              error: o.error,
              observations: o.observations.length,
              durationMs: o.durationMs,
            })),
          } as object,
        },
      }),
    );

    return {
      jobId: job.id,
      status: "failed",
      scope: request.scope,
      target: null,
      found: 0,
      newDevices: 0,
      updatedDevices: 0,
      durationMs,
      collectors: outcomes.map((o) => ({
        source: o.source,
        ok: o.ok,
        detail: o.detail,
        error: o.error,
        observations: o.observations.length,
        durationMs: o.durationMs,
      })),
      devices: [],
    };
  }
}

/**
 * The devices this operator has found.
 */
export async function listDiscoveredDevices(
  tenantId: string,
  options: { status?: string; siteId?: string; limit?: number } = {},
): Promise<DiscoveredDeviceView[]> {
  const rows = await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.findMany({
      where: {
        tenantId,
        ...(options.status ? { status: options.status } : {}),
        ...(options.siteId ? { siteId: options.siteId } : {}),
      },
      orderBy: [{ status: "asc" }, { lastSeenAt: "desc" }],
      take: options.limit ?? 200,
    }),
  );

  return rows.map(toDeviceView);
}

/**
 * One device.
 */
export async function getDiscoveredDevice(
  tenantId: string,
  deviceId: string,
): Promise<DiscoveredDeviceView | null> {
  const row = await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.findFirst({
      where: { id: deviceId, tenantId },
    }),
  );

  return row ? toDeviceView(row) : null;
}

/**
 * The devices at a site, and the sites themselves.
 *
 * Both are needed by the interface: the device list to show, and the site
 * list to offer as a place to put a device that has not got one.
 */
export async function listSites(tenantId: string): Promise<
  Array<{ id: string; name: string; code: string; isActive: boolean }>
> {
  return withTenant(tenantId, (tx) =>
    tx.site.findMany({
      where: { tenantId },
      select: { id: true, name: true, code: true, isActive: true },
      orderBy: { name: "asc" },
    }),
  );
}

/**
 * Normalise an address the operator typed, if they typed one.
 */
export function normaliseTypedAddress(
  value: string | null | undefined,
): string | null {
  return normaliseIp(value ?? null) ?? normaliseMac(value ?? null);
}
