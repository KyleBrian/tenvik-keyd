/**
 * Scanning a MikroTik.
 *
 * The platform can already write to a router and read it back. This module
 * is the read side, and it exists for the two questions an operator asks
 * before they trust anything else:
 *
 *   "Is my router reachable, and is it the thing I think it is?"
 *   "What is actually live on it right now?"
 *
 * Three questions, one connection:
 *
 *   1. What is this thing?   model, RouterOS version, uptime, memory.
 *   2. Is it wired?          the four settings, read back.
 *   3. What is it doing?     the active PPPoE and hotspot sessions.
 *
 * A scan NEVER writes. The only way this platform changes a router is
 * configureRadius(), which is called from exactly one place and is
 * deliberately separate from everything here. An operator who is not sure
 * about a router should be able to look at it without changing it.
 *
 * The connection is opened per operation and closed in a finally block, so a
 * scan never leaves a socket sitting on a machine in a datacentre.
 */

import { RouterOsClient, type RouterOsReply } from "./routeros";
import { normaliseRouterOsSessions } from "./session-log";

/** What the router says it is. */
export interface RouterIdentity {
  model: string | null;
  version: string | null;
  uptime: string | null;
  boardName: string | null;
  freeMemory: string | null;
  cpuLoad: string | null;
}

/**
 * The four settings that have to be true for the platform to work.
 *
 * `radiusClient` is null when the scan was not told which RADIUS server to
 * look for. "Unknown" and "not set" are different answers and are reported
 * differently — a scan that says "the RADIUS client is not configured" when
 * it simply did not know where to look is worse than useless.
 */
export interface RouterWiring {
  radiusClient: boolean | null;
  pppRadius: boolean;
  hotspotRadius: boolean;
  coaIncoming: boolean;
}

/** One live session, as read off the router. */
export interface LiveSessionView {
  accessType: "pppoe" | "hotspot";
  username: string | null;
  macAddress: string | null;
  ipAddress: string | null;
  uptimeSeconds: number;
  bytesIn: string;
  bytesOut: string;
}

/** The result of a scan. It never throws; the failure is in the result. */
export interface RouterScan {
  ok: boolean;
  host: string;
  identity: RouterIdentity | null;
  wiring: RouterWiring | null;
  sessions: LiveSessionView[];
  error: string | null;
  durationMs: number;
}

/**
 * Addresses a scan may not reach.
 *
 * A scan opens an outbound TCP connection to an address the caller chose,
 * which is the shape of a request forgery problem. The genuine target is a
 * router on the operator's own network, so the private ranges are allowed —
 * they have to be.
 *
 * What is refused is the link-local range, because that is where a cloud
 * instance's metadata service lives. A platform that can be told to
 * connect to 169.254.169.254 will hand back somebody else's credentials to
 * whoever asked, and no router is ever addressed there.
 */
export function isAllowedRouterHost(host: string): boolean {
  const trimmed = host.trim().toLowerCase();
  if (!trimmed) return false;

  // A bare hostname is not an address, and resolving it here would let a
  // caller point the platform at a name that resolves to anything.
  if (!/^[0-9.]+$/.test(trimmed)) return false;

  const parts = trimmed.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }

  const [a, b] = parts as [number, number, number, number];

  // 169.254.0.0/16 — link-local, including the cloud metadata address.
  if (a === 169 && b === 254) return false;
  // 0.0.0.0/8 — "this network".
  if (a === 0) return false;
  // 224.0.0.0/4 — multicast, and 240.0.0.0/4 — reserved.
  if (a >= 224) return false;

  return true;
}

/** Read the identity fields out of the router's resource reply. */
export function identityFromResource(
  resource: RouterOsReply,
): RouterIdentity {
  return {
    model: resource["board-name"] ?? resource["model"] ?? null,
    version: resource["version"] ?? null,
    uptime: resource["uptime"] ?? null,
    boardName: resource["board-name"] ?? null,
    freeMemory: resource["free-memory"] ?? null,
    cpuLoad: resource["cpu-load"] ?? null,
  };
}

/**
 * Read the live sessions off a router.
 *
 * PPPoE and hotspot come from two different endpoints and are kept apart,
 * because they are provisioned differently, billed differently and fail
 * differently. A merged list would hide exactly the thing an operator is
 * looking for.
 */
export async function readLiveSessions(
  client: RouterOsClient,
): Promise<LiveSessionView[]> {
  const [pppRows, hotspotRows] = await Promise.all([
    client.activePppSessions(),
    client.activeHotspotUsers(),
  ]);

  const sessions = [
    ...normaliseRouterOsSessions(pppRows, "pppoe"),
    ...normaliseRouterOsSessions(hotspotRows, "hotspot"),
  ];

  return sessions.map((session) => ({
    accessType: session.accessType === "hotspot" ? "hotspot" : "pppoe",
    username: session.username,
    macAddress: session.macAddress,
    ipAddress: session.ipAddress,
    uptimeSeconds: Number(session.seconds),
    bytesIn: session.bytesIn.toString(),
    bytesOut: session.bytesOut.toString(),
  }));
}

/**
 * Scan a router: log in over the RouterOS API, read its identity, read back
 * its RADIUS wiring, and read its live sessions.
 *
 * It never throws. A scan of an unreachable router returns a result that says
 * so, because a scan is a diagnostic and a diagnostic that throws is a
 * diagnostic that loses the message.
 */
export async function scanRouter(options: {
  host: string;
  port?: number;
  username: string;
  password: string;
  radiusIp?: string | null;
  timeoutMs?: number;
}): Promise<RouterScan> {
  const started = Date.now();
  const client = new RouterOsClient(options);

  try {
    await client.login();
    const resource = await client.systemResource();

    const [radiusClient, pppRadius, hotspotRadius, coaIncoming, sessions] =
      await Promise.all([
        options.radiusIp
          ? client.radiusClientConfigured(options.radiusIp)
          : Promise.resolve(null),
        client.pppRadiusEnabled(),
        client.hotspotRadiusEnabled(),
        client.coaIncomingEnabled(),
        readLiveSessions(client),
      ]);

    return {
      ok: true,
      host: options.host,
      identity: identityFromResource(resource),
      wiring: { radiusClient, pppRadius, hotspotRadius, coaIncoming },
      sessions,
      error: null,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      host: options.host,
      identity: null,
      wiring: null,
      sessions: [],
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - started,
    };
  } finally {
    client.close();
  }
}
