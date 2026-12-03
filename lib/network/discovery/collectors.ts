/**
 * The mechanisms that find things.
 *
 * WHY THERE ARE SEVERAL
 *
 * No single protocol sees a whole network. Each one sees a slice of it,
 * and the slices overlap:
 *
 *   MNDP        MikroTik's own neighbour protocol. Speaks between
 *               MikroTiks, with no credentials and no configuration, and
 *               reports a model, a board, a version and a MAC address.
 *               It is the highest-quality source for the hardware the
 *               platform actually manages.
 *
 *   LLDP / CDP  The open and Cisco neighbour protocols, carried over
 *               SNMP. These see the switches, the access points and the
 *               cabinets, and they see the MikroTiks too.
 *
 *   DHCP        The router's own lease table. It sees everything that
 *               asks for an address, with the hostname the client asked
 *               for, and the MAC address it asked with.
 *
 *   ARP         The router's neighbour table. It sees everything that has
 *               talked to the router recently, whether or not it uses
 *               DHCP.
 *
 *   Sweep       An outbound connection to each address in a range. The
 *               only mechanism that finds a device with every management
 *               port closed, and the slowest one.
 *
 * The platform runs the cheap, informative ones first and uses the sweep
 * only where it has to.
 *
 * A MIKROTIK'S NEIGHBOUR TABLE IS THE BIG ONE
 *
 * RouterOS 7 reads LLDP and CDP as well as MNDP, and puts all three in
 * `/ip/neighbor/print`. So ONE authenticated read of a router's neighbour
 * table reveals the MikroTiks, the switches and the access points around
 * it, with their models and their addresses.
 *
 * That is what makes this zero-touch rather than zero-typing: the
 * platform needs exactly ONE router it can already log in to, and it
 * finds the rest of the network from there.
 *
 * NOTH HERE THROWS
 *
 * A collector that cannot reach its target reports why and returns
 * nothing. A discovery run that dies because one mechanism failed would
 * throw away the five mechanisms that worked.
 */

import { RouterOsClient, type RouterOsReply } from "../routeros";
import { scanNetwork, probeRouterOsApi, probeWebIdentity } from "../discover";
import { snmpWalk, oidIndex, type Varbind } from "./snmp";
import {
  normaliseIp,
  normaliseMac,
  type DeviceObservation,
  type DiscoverySource,
} from "./identity";

// ---------------------------------------------------------------------------
// The outcome of one collector
// ---------------------------------------------------------------------------

export interface CollectorOutcome {
  source: DiscoverySource;
  ok: boolean;
  observations: DeviceObservation[];
  /** Hosts with at least one scanned TCP port responding during a subnet sweep. */
  reachableHosts?: string[];
  /** A sentence about what happened. Shown to the operator. */
  detail: string;
  error: string | null;
  durationMs: number;
}

/**
 * Build a failed outcome.
 *
 * The error message is kept, not swallowed. "the router refused the
 * login" and "the neighbour table was empty" are different answers and
 * only one of them tells the operator what to do next.
 */
function failed(
  source: DiscoverySource,
  error: unknown,
  startedAt: number,
): CollectorOutcome {
  return {
    source,
    ok: false,
    observations: [],
    detail:
      error instanceof Error ? error.message : String(error ?? "unknown error"),
    error: error instanceof Error ? error.message : String(error ?? "unknown error"),
    durationMs: Date.now() - startedAt,
  };
}

// ---------------------------------------------------------------------------
// MNDP, LLDP and CDP, read from a MikroTik
// ---------------------------------------------------------------------------

/**
 * Read a router's neighbour table.
 *
 * RouterOS 7 puts MNDP, LLDP and CDP neighbours in the same table, and
 * each row says which protocol it came from. The platform does not need
 * to care: it wants the neighbours, and it wants to know what they are.
 *
 * The row is read defensively, because the field names changed between
 * RouterOS versions — "address" in some, "ip-address" in others — and a
 * neighbour table that is missing one field is still a neighbour table
 * worth reading.
 */
export async function collectRouterNeighbors(
  client: RouterOsClient,
): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const rows = await client.command(["/ip/neighbor/print"]);
    const observations: DeviceObservation[] = [];

    for (const row of rows) {
      const observation = neighborRowToObservation(row);
      if (observation) observations.push(observation);
    }

    return {
      source: "mndp",
      ok: true,
      observations,
      detail:
        observations.length === 0
          ? "the router's neighbour table is empty"
          : `the router's neighbour table listed ${observations.length} device(s)`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("mndp", err, startedAt);
  }
}

/**
 * Turn one neighbour row into an observation.
 *
 * A row with neither an address nor a MAC address is not a device the
 * platform can act on, so it is skipped rather than stored as a row with
 * nothing in it.
 */
function neighborRowToObservation(row: RouterOsReply): DeviceObservation | null {
  const ipAddress =
    normaliseIp(row["address"] ?? row["ip-address"] ?? null) ?? null;
  const macAddress = normaliseMac(row["mac-address"] ?? null);

  if (!ipAddress && !macAddress) return null;

  const identity = row["identity"]?.trim() || null;
  const platform = row["platform"]?.trim() || null;
  const board = row["board"]?.trim() || null;
  const version = row["version"]?.trim() || null;
  const systemDescription = row["system-description"]?.trim() || null;

  // The system description is the most descriptive string on the row. A
  // MikroTik's is "MikroTik hAP ac2 MikroTik 7.1"; a switch's is the
  // model and the version together. It is kept whole, because chopping it
  // up guesses.
  const model = board ?? systemDescription ?? null;

  const metadata: Record<string, unknown> = {};
  if (row["interface"]) metadata.interface = row["interface"];
  if (row["system-type"]) metadata.systemType = row["system-type"];
  if (systemDescription) metadata.systemDescription = systemDescription;
  if (row["unmanaged"]) metadata.unmanaged = row["unmanaged"];

  return {
    ipAddress,
    macAddress,
    hostname: identity,
    manufacturer: platform,
    model,
    osVersion: version,
    deviceType: null,
    source: "mndp",
    apiPort: null,
    apiProtocol: null,
    webPort: null,
    sshPort: null,
    openPorts: [],
    capabilities: [],
    metadata,
  };
}

// ---------------------------------------------------------------------------
// DHCP
// ---------------------------------------------------------------------------

/**
 * Read a router's DHCP lease table.
 *
 * This is the richest source of HOSTNAMES: the lease table records the
 * name the client asked for, which is often the name a human gave the
 * device.
 *
 * A lease that is not in use is not a device that is there. Dynamic and
 * static leases both count — a static lease is a device the operator
 * pinned an address for, which is exactly the kind of device worth
 * knowing about.
 */
export async function collectDhcpLeases(
  client: RouterOsClient,
): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const rows = await client.command(["/ip/dhcp-server/lease/print"]);
    const observations: DeviceObservation[] = [];

    for (const row of rows) {
      const macAddress = normaliseMac(
        row["mac-address"] ?? row["active-mac-address"] ?? null,
      );
      const ipAddress =
        normaliseIp(row["address"] ?? row["active-address"] ?? null) ?? null;
      const hostname = row["host-name"]?.trim() || null;

      if (!macAddress && !ipAddress && !hostname) continue;

      // A lease whose status says it is not in use describes a device that
      // is not on the network. It is kept, because "this address is
      // reserved for a device that is not here" is useful — but it is
      // marked, so it is not presented as a live device.
      const status = row["status"] ?? "";
      const active = status === "bound" || status === "active";

      observations.push({
        ipAddress,
        macAddress,
        hostname,
        manufacturer: null,
        model: null,
        osVersion: null,
        deviceType: null,
        source: "dhcp",
        openPorts: [],
        capabilities: [],
        metadata: {
          ...(row["server"] ? { dhcpServer: row["server"] } : {}),
          ...(row["comment"] ? { comment: row["comment"] } : {}),
          ...(active ? {} : { leaseStatus: status || "unknown" }),
        },
      });
    }

    return {
      source: "dhcp",
      ok: true,
      observations,
      detail: `the router's DHCP table listed ${observations.length} lease(s)`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("dhcp", err, startedAt);
  }
}

// ---------------------------------------------------------------------------
// ARP
// ---------------------------------------------------------------------------

/**
 * Read a router's ARP table.
 *
 * The ARP table is the router's memory of who it has talked to. It is
 * the mechanism that finds a device with no DHCP lease — a statically
 * addressed server, a printer, a camera — because such a device still
 * has to be reachable to be useful.
 *
 * Incomplete entries are skipped: an entry the router has not filled in
 * is an address it has heard of but not spoken to, and there is no MAC
 * address behind it to record.
 */
export async function collectArpTable(
  client: RouterOsClient,
): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const rows = await client.command(["/ip/arp/print"]);
    const observations: DeviceObservation[] = [];

    for (const row of rows) {
      const macAddress = normaliseMac(row["mac-address"] ?? null);
      const ipAddress = normaliseIp(row["address"] ?? null);

      if (!macAddress) continue;
      if (!ipAddress) continue;

      const complete = row["complete"];
      if (complete === "false" || complete === "no") continue;

      observations.push({
        ipAddress,
        macAddress,
        hostname: null,
        manufacturer: null,
        model: null,
        osVersion: null,
        deviceType: null,
        source: "arp",
        openPorts: [],
        capabilities: [],
        metadata: {
          ...(row["interface"] ? { interface: row["interface"] } : {}),
          ...(row["dynamic"] ? { dynamic: row["dynamic"] } : {}),
        },
      });
    }

    return {
      source: "arp",
      ok: true,
      observations,
      detail: `the router's ARP table listed ${observations.length} device(s)`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("arp", err, startedAt);
  }
}

// ---------------------------------------------------------------------------
// The router's own addresses and interfaces
// ---------------------------------------------------------------------------

/**
 * Read the router's own addresses and the interfaces it has.
 *
 * The addresses are the router's own — the device's identity on the
 * network, which the platform needs so that the neighbour table can be
 * interpreted: a neighbour on the same subnet as the router's own address
 * is on the router's side of the network.
 *
 * The interfaces carry the management capabilities: a router with the API
 * service on an interface is reachable over the API, and a router with
 * only "ethernet" and "bridge" interfaces is a switch in routerboard
 * clothing.
 */
export async function collectRouterInterfaces(
  client: RouterOsClient,
): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const [addressRows, interfaceRows] = await Promise.all([
      client.command(["/ip/address/print"]),
      client.command(["/interface/print"]),
    ]);

    const observations: DeviceObservation[] = [];
    const openPorts: number[] = [];
    const capabilities: string[] = [];

    for (const row of interfaceRows) {
      const type = row["type"]?.toLowerCase() ?? "";
      const name = row["name"] ?? "";

      if (row["running"] === "false") continue;

      // The services a router exposes. RouterOS names them "api",
      // "api-ssl", "www", "www-ssl", "winbox" and "ssh".
      if (type === "api") {
        openPorts.push(8728);
        capabilities.push("api");
      }
      if (type === "api-ssl") {
        openPorts.push(8729);
        capabilities.push("api-ssl");
      }
      if (type === "www") {
        openPorts.push(80);
        capabilities.push("web");
      }
      if (type === "www-ssl") {
        openPorts.push(443);
        capabilities.push("web");
      }
      if (type === "winbox") {
        openPorts.push(8291);
        capabilities.push("winbox");
      }
      if (type === "ssh") {
        openPorts.push(22);
        capabilities.push("ssh");
      }

      void name;
    }

    for (const row of addressRows) {
      const ipAddress = normaliseIp(row["address"] ?? null);
      if (!ipAddress) continue;

      observations.push({
        ipAddress,
        macAddress: null,
        hostname: null,
        manufacturer: "MikroTik",
        model: null,
        osVersion: null,
        deviceType: null,
        source: "mndp",
        openPorts: [...new Set(openPorts)],
        capabilities: [...new Set(capabilities)] as DeviceObservation["capabilities"],
        metadata: {
          ...(row["interface"] ? { interface: row["interface"] } : {}),
          ...(row["network"] ? { network: row["network"] } : {}),
          isRouter: true,
        },
      });
    }

    return {
      source: "mndp",
      ok: true,
      observations,
      detail:
        observations.length === 0
          ? "the router reported no addresses of its own"
          : `the router reported ${observations.length} address(es) and ${capabilities.length} management service(s)`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("mndp", err, startedAt);
  }
}

// ---------------------------------------------------------------------------
// LLDP and CDP over SNMP
// ---------------------------------------------------------------------------

/** The LLDP remote-systems table. */
const LLDP_REMOTE_TABLE = "1.3.6.1.0.8802.1.1.2.1.4.1.1";
const LLDP_SYS_NAME = `${LLDP_REMOTE_TABLE}.9`;
const LLDP_SYS_DESC = `${LLDP_REMOTE_TABLE}.8`;
const LLDP_CHASSIS_ID = `${LLDP_REMOTE_TABLE}.2`;
const LLDP_PORT_ID = `${LLDP_REMOTE_TABLE}.7`;
const LLDP_MAN_ADDR_IP = `${LLDP_REMOTE_TABLE}.5.3`;

/** The CDP cache table. */
const CDP_CACHE_ENTRY = "1.3.6.1.4.1.9.9.23.1.2.1.1";
const CDP_ADDRESS = `${CDP_CACHE_ENTRY}.2`;
const CDP_VERSION = `${CDP_CACHE_ENTRY}.3`;
const CDP_DEVICE_ID = `${CDP_CACHE_ENTRY}.4`;
const CDP_DEVICE_PORT = `${CDP_CACHE_ENTRY}.5`;
const CDP_PLATFORM = `${CDP_CACHE_ENTRY}.6`;

/**
 * Group a walk's varbinds by the row they belong to.
 *
 * A table walk returns one varbind per cell, and the row index at the end
 * of the OID is what says which row the cell is in. Two neighbours on
 * different ports have different indexes, and that is how they stay
 * apart.
 */
function groupByRow(
  varbinds: Varbind[],
  columnOid: string,
): Map<string, string> {
  const rows = new Map<string, string>();

  for (const binding of varbinds) {
    const index = oidIndex(binding.oid, columnOid);
    if (index === null) continue;
    if (!rows.has(index)) rows.set(index, binding.value);
  }

  return rows;
}

/**
 * Read LLDP neighbours from a device over SNMP.
 *
 * LLDP is the open protocol, and it is what a modern switch speaks. The
 * device is usually a switch, and its neighbours are the things plugged
 * into it — the access points, the edge routers, the cameras.
 *
 * A device that does not speak LLDP answers with noSuchName or nothing
 * at all, and that is reported as "this device does not speak LLDP"
 * rather than as a failure of the whole run.
 */
export async function collectLldpNeighbors(options: {
  host: string;
  community: string;
  timeoutMs?: number;
}): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const [names, descriptions, chassis, ports, addresses] = await Promise.all([
      snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, LLDP_SYS_NAME),
      snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, LLDP_SYS_DESC),
      snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, LLDP_CHASSIS_ID),
      snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, LLDP_PORT_ID),
      snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, LLDP_MAN_ADDR_IP),
    ]);

    const nameRows = groupByRow(names, LLDP_SYS_NAME);
    const descriptionRows = groupByRow(descriptions, LLDP_SYS_DESC);
    const chassisRows = groupByRow(chassis, LLDP_CHASSIS_ID);
    const portRows = groupByRow(ports, LLDP_PORT_ID);
    const addressRows = groupByRow(addresses, LLDP_MAN_ADDR_IP);

    const observations: DeviceObservation[] = [];

    for (const [index, hostname] of nameRows) {
      const ipAddress = normaliseIp(addressRows.get(index) ?? null);

      observations.push({
        ipAddress,
        macAddress: null,
        hostname: hostname.trim() || null,
        manufacturer: null,
        model: descriptionRows.get(index)?.trim() || null,
        osVersion: null,
        deviceType: null,
        source: "lldp",
        openPorts: [],
        capabilities: [],
        metadata: {
          ...(chassisRows.get(index)
            ? { chassisId: chassisRows.get(index) }
            : {}),
          ...(portRows.get(index) ? { portId: portRows.get(index) } : {}),
          lldpIndex: index,
        },
      });
    }

    return {
      source: "lldp",
      ok: true,
      observations,
      detail:
        observations.length === 0
          ? "the device speaks SNMP but reported no LLDP neighbours"
          : `the device reported ${observations.length} LLDP neighbour(s)`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("lldp", err, startedAt);
  }
}

/**
 * Read CDP neighbours from a device over SNMP.
 *
 * CDP is Cisco's protocol, and it is what Cisco switches speak. It is
 * also the protocol that carries the most useful string on the wire: the
 * platform, which says "Cisco IOS Software, C2960 Software..." — the
 * model and the version in one line.
 */
export async function collectCdpNeighbors(options: {
  host: string;
  community: string;
  timeoutMs?: number;
}): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const [addresses, versions, deviceIds, devicePorts, platforms] =
      await Promise.all([
        snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, CDP_ADDRESS),
        snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, CDP_VERSION),
        snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, CDP_DEVICE_ID),
        snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, CDP_DEVICE_PORT),
        snmpWalk({ host: options.host, community: options.community, timeoutMs: options.timeoutMs }, CDP_PLATFORM),
      ]);

    const addressRows = groupByRow(addresses, CDP_ADDRESS);
    const versionRows = groupByRow(versions, CDP_VERSION);
    const deviceIdRows = groupByRow(deviceIds, CDP_DEVICE_ID);
    const devicePortRows = groupByRow(devicePorts, CDP_DEVICE_PORT);
    const platformRows = groupByRow(platforms, CDP_PLATFORM);

    const observations: DeviceObservation[] = [];

    for (const [index, ip] of addressRows) {
      const ipAddress = normaliseIp(ip);
      const deviceId = deviceIdRows.get(index)?.trim() || null;
      const platform = platformRows.get(index)?.trim() || null;
      const version = versionRows.get(index)?.trim() || null;

      observations.push({
        ipAddress,
        macAddress: null,
        hostname: deviceId,
        manufacturer: platform,
        model: platform ? platform.split(/[,\s]/)[0]! : null,
        osVersion: version,
        deviceType: null,
        source: "cdp",
        openPorts: [],
        capabilities: [],
        metadata: {
          ...(devicePortRows.get(index)
            ? { devicePort: devicePortRows.get(index) }
            : {}),
          cdpIndex: index,
        },
      });
    }

    return {
      source: "cdp",
      ok: true,
      observations,
      detail:
        observations.length === 0
          ? "the device speaks SNMP but reported no CDP neighbours"
          : `the device reported ${observations.length} CDP neighbour(s)`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("cdp", err, startedAt);
  }
}

// ---------------------------------------------------------------------------
// The sweep
// ---------------------------------------------------------------------------

/**
 * Sweep a range for MikroTiks.
 *
 * This is the slowest mechanism and the last one to be tried, because it
 * touches every address in a range and a range that is not on the
 * operator's own network is a port scan of somebody else's.
 *
 * The range checking is not repeated here. `expandRange` refuses
 * anything outside the private ranges, and it is called before the sweep
 * is ever scheduled.
 */
export async function collectSubnetSweep(options: {
  range: string;
  timeoutMs?: number;
}): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const result = await scanNetwork(options.range, {
      timeoutMs: options.timeoutMs,
    });

    const observations: DeviceObservation[] = result.routers.map((router) => ({
      ipAddress: router.host,
      macAddress: null,
      hostname: router.identity,
      manufacturer: "MikroTik",
      model: router.model,
      osVersion: router.version,
      deviceType: null,
      source: "scan" as DiscoverySource,
      apiPort: router.port,
      apiProtocol: router.port === 8729 ? "api-ssl" : "api",
      webPort: router.openPorts.includes(443)
        ? 443
        : router.openPorts.includes(80)
          ? 80
          : null,
      sshPort: router.openPorts.includes(22) ? 22 : null,
      openPorts: router.openPorts,
      capabilities: [],
      metadata: { fingerprint: router.fingerprint },
    }));

    return {
      source: "scan",
      ok: true,
      observations,
      reachableHosts: result.reachableHosts,
      detail:
        result.routers.length === 0
          ? `nothing on ${result.range} answered as a MikroTik (${result.hostsChecked} addresses checked)`
          : `${result.routers.length} MikroTik(s) answered on ${result.range} (${result.hostsChecked} addresses checked)`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("scan", err, startedAt);
  }
}

// ---------------------------------------------------------------------------
// Probing one host
// ---------------------------------------------------------------------------

/**
 * Probe one host for a RouterOS API and a web interface.
 *
 * This is what identifies a device that was found by address rather than
 * by a neighbour table: the API answers "!trap / not logged in", which
 * nothing else on that port says, and the web page carries the model and
 * the version.
 *
 * No credential is used and nothing is written.
 */
export async function probeHost(
  host: string,
  timeoutMs = 1500,
): Promise<CollectorOutcome> {
  const startedAt = Date.now();

  try {
    const openPorts: number[] = [];
    const capabilities: DeviceObservation["capabilities"] = [];
    let model: string | null = null;
    let version: string | null = null;
    let apiPort: number | null = null;
    let apiProtocol: string | null = null;
    let webPort: number | null = null;

    for (const port of [8728, 8729]) {
      if (await probeRouterOsApi(host, port, timeoutMs)) {
        openPorts.push(port);
        capabilities.push(port === 8729 ? "api-ssl" : "api");
        apiPort = port;
        apiProtocol = port === 8729 ? "api-ssl" : "api";
        break;
      }
    }

    for (const port of [443, 80]) {
      const identity = await probeWebIdentity(host, port, timeoutMs);
      if (identity.isMikrotik) {
        openPorts.push(port);
        capabilities.push("web");
        webPort = port;
        model = identity.model ?? model;
        version = identity.version ?? version;
        break;
      }
    }

    if (apiPort === null && webPort === null) {
      return {
        source: "scan",
        ok: true,
        observations: [],
        detail: `${host} did not answer as a MikroTik`,
        error: null,
        durationMs: Date.now() - startedAt,
      };
    }

    return {
      source: "scan",
      ok: true,
      observations: [
        {
          ipAddress: host,
          macAddress: null,
          hostname: null,
          manufacturer: "MikroTik",
          model,
          osVersion: version,
          deviceType: null,
          source: "scan",
          apiPort,
          apiProtocol,
          webPort,
          sshPort: null,
          openPorts,
          capabilities,
          metadata: {},
        },
      ],
      detail: `${host} answered as a MikroTik`,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return failed("scan", err, startedAt);
  }
}
