/**
 * One router, in detail.
 *
 * WHAT THIS ANSWERS
 *
 * The operator opens a router and wants to know four things, in this
 * order:
 *
 *   1. Is it up? Right now, not "was it up when the last job ran".
 *   2. Who is on it? Their addresses, their MACs, their names.
 *   3. Who is connected? And is their internet actually working?
 *   4. What is this place earning?
 *
 * THE ONE RULE THAT SHAPES EVERYTHING HERE
 *
 * A router that cannot be reached must not break the page.
 *
 * That sounds obvious until you write it down, because the obvious
 * implementation — log in, read the tables, show them — turns a dead
 * router into a slow page or an error page. And a dead router is the
 * NORMAL case: it is the reason the operator opened the page.
 *
 * So every read from the router is wrapped, every failure becomes a
 * sentence rather than an exception, and the page is assembled from what
 * the DATABASE knows first and what the ROUTER adds second.
 *
 * WHICH SOURCE ANSWERS WHICH QUESTION
 *
 * The router knows: who is connected right now, what addresses the DHCP
 * server has handed out, and how much traffic is moving.
 *
 * The database knows: who is entitled to service, who paid, which place
 * a router serves, and what the last recorded session was.
 *
 * Neither is complete on its own. The router cannot say whether a
 * subscriber has paid — it does not know the price list. The database
 * cannot say who is connected — it only knows what it saw last time.
 *
 * So the two are combined, and the combination is where the third state
 * comes from: a session the router reports, joined against an
 * entitlement the database holds.
 */

import { withTenant } from "@/lib/db";
import { readRouterPassword } from "./router-credentials";
import { directRouterAccessFailure } from "./router-target";
import { RouterOsClient, type RouterOsReply } from "./routeros";
import { normaliseMac, normaliseRouterOsSessions } from "./session-log";
import {
  classifyConnection,
  entitlementHasEnded,
  mergeClientObservations,
  summariseConnections,
  type ClientObservation,
  type ConnectionState,
} from "./connection-state";

// ---------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------

/** The router, as the platform has it on file. */
export interface RouterRecord {
  id: string;
  name: string;
  nasName: string;
  shortName: string | null;
  vendor: string;
  ipAddress: string | null;
  coaPort: number;
  apiPort: number;
  isActive: boolean;
  wiringStatus: string;
  lastVerifiedAt: Date | null;
  hotspotPortal: boolean;
  radiusServerIp: string | null;
  model: string | null;
  osVersion: string | null;
  routerIdentity: string | null;
  macAddress: string | null;
  lastSyncedAt: Date | null;
  healthStatus: string;
  healthCheckedAt: Date | null;
  healthError: string | null;
  siteId: string | null;
  site: {
    id: string;
    name: string;
    code: string;
    region: string | null;
    address: string | null;
  } | null;
}

/** A subscriber, in the shape the router screens need. */
export interface SubscriberStub {
  id: string;
  name: string;
  accountNumber: string;
  planName: string;
  accessType: string;
  status: string;
  isTrial: boolean;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  macAddress: string | null;
}

/** A client of a router. */
export interface RouterClient {
  macAddress: string | null;
  ipAddresses: string[];
  hostnames: string[];
  /**
   * Why this client is on this router:
   *
   *   lease      the router's own DHCP table says so, right now
   *   session    the platform has a session log for this router
   *   site       the subscriber is served from this router's site, and
   *              the platform has not seen their device on this router
   */
  basis: "lease" | "session" | "site";
  subscriber: SubscriberStub | null;
}

/** One connection, and its state. */
export interface RouterConnection {
  /** Stable across renders, so React does not shuffle the rows. */
  key: string;
  state: ConnectionState;
  subscriber: SubscriberStub | null;
  macAddress: string | null;
  ipAddress: string | null;
  /** The RouterOS interface the session is on. */
  interfaceName: string | null;
  /** How long the session has been up, in seconds. */
  uptimeSeconds: number | null;
  /** When the platform last saw this session. */
  lastSeenAt: Date | null;
  accessType: string | null;
  bytesIn: bigint;
  bytesOut: bigint;
  /**
   * Where the session came from:
   *
   *   routeros   read from the router, just now
   *   recorded   the platform's own session log, because the router did
   *              not answer
   */
  source: "routeros" | "recorded" | "known";
}

/** What came back from the router, or why nothing did. */
export interface RouterLiveState {
  /** Did the platform get an answer? */
  reachable: boolean;
  /** The sentence shown when it did not. */
  error: string | null;
  /** Which credentials were used, and whether there were any. */
  credentials: "router" | "environment" | "none";
  /** The DHCP leases, when the router answered. */
  leases: RouterOsReply[];
  /** The live sessions, when the router answered. */
  sessions: Array<{
    accessType: "pppoe" | "hotspot";
    username: string | null;
    macAddress: string | null;
    ipAddress: string | null;
    uptimeSeconds: number;
    bytesIn: bigint;
    bytesOut: bigint;
    interfaceName: string | null;
  }>;
  /** The router's own identity, when it answered. */
  identity: {
    model: string | null;
    version: string | null;
    uptime: string | null;
    freeMemory: string | null;
    cpuLoad: string | null;
  } | null;
  /** The measured traffic counters. */
  traffic: { rxBytes: bigint; txBytes: bigint } | null;
  /** How long the read took. */
  durationMs: number;
}

/** Everything the router page needs. */
export interface RouterDetail {
  router: RouterRecord;
  clients: RouterClient[];
  connections: RouterConnection[];
  counts: ReturnType<typeof summariseConnections>;
  live: RouterLiveState;
}

// ---------------------------------------------------------------------------
// Reading the router row
// ---------------------------------------------------------------------------

/**
 * The router, and the place it serves.
 *
 * Null when the router does not exist in this operator's account — which
 * is the answer a page must give when it is asked about a router that
 * belongs to somebody else. The lookup is inside withTenant, so the
 * row-level security policies refuse the read before it happens.
 */
export async function routerRecord(
  tenantId: string,
  routerId: string,
): Promise<RouterRecord | null> {
  return withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: routerId, tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        shortName: true,
        vendor: true,
        ipAddress: true,
        coaPort: true,
        apiPort: true,
        isActive: true,
        wiringStatus: true,
        lastVerifiedAt: true,
        hotspotPortal: true,
        radiusServerIp: true,
        model: true,
        osVersion: true,
        routerIdentity: true,
        macAddress: true,
        lastSyncedAt: true,
        healthStatus: true,
        healthCheckedAt: true,
        healthError: true,
        siteId: true,
        site: {
          select: {
            id: true,
            name: true,
            code: true,
            region: true,
            address: true,
          },
        },
      },
    }),
  );
}

// ---------------------------------------------------------------------------
// Reading the router itself
// ---------------------------------------------------------------------------

/**
 * How long to wait for a router before giving up on it.
 *
 * A page that waits ten seconds for a dead router is a page the operator
 * learns to avoid. Four seconds is long enough for a router on a slow
 * link to answer and short enough that a dead one is not felt.
 */
const LIVE_TIMEOUT_MS = 4000;

/**
 * Read the router: its identity, its leases, its sessions and its
 * traffic counters.
 *
 * IT NEVER THROWS. A router that is down, a router that refuses the
 * login, a router that answers the login and then fails to list its
 * leases — all of them come back as a result with an explanation, and
 * the page is assembled from the database instead.
 */
export async function readRouterLive(
  tenantId: string,
  routerId: string,
): Promise<RouterLiveState> {
  const startedAt = Date.now();

  const row = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: routerId, tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        ipAddress: true,
        apiPort: true,
        routerUsername: true,
        routerPassword: true,
      },
    }),
  );

  if (!row) {
    return {
      reachable: false,
      error: "that router is not registered in this organisation",
      credentials: "none",
      leases: [],
      sessions: [],
      identity: null,
      traffic: null,
      durationMs: Date.now() - startedAt,
    };
  }

  const connectorBlock = await directRouterAccessFailure(tenantId, routerId);
  if (connectorBlock) {
    return {
      reachable: false,
      error: connectorBlock.error,
      credentials: "none",
      leases: [],
      sessions: [],
      identity: null,
      traffic: null,
      durationMs: Date.now() - startedAt,
    };
  }

  // The credentials may be stored per router, or inherited from the
  // deployment for the routers that were registered before the platform
  // stored them. When only one of the pair is stored, the environment
  // must NOT fill in the other: those credentials belong to a different
  // router and would fail for a reason that looks like a dead router.
  const username =
    row.routerUsername ??
    (row.routerPassword ? null : (process.env.ROUTEROS_USER ?? null));
  const storedPassword = readRouterPassword(
    tenantId,
    row.routerPassword,
    row.routerUsername,
  );

  if (!username || !storedPassword) {
    return {
      reachable: false,
      error:
        "the platform has no RouterOS credentials for this router, so it cannot ask it anything. Set the router's RouterOS username and password on the network page.",
      credentials: "none",
      leases: [],
      sessions: [],
      identity: null,
      traffic: null,
      durationMs: Date.now() - startedAt,
    };
  }

  const credentials = row.routerUsername ? "router" : "environment";
  const client = new RouterOsClient({
    host: row.ipAddress ?? row.nasName,
    port: row.apiPort,
    username,
    password: storedPassword,
    timeoutMs: LIVE_TIMEOUT_MS,
  });

  try {
    await client.login();

    const [resource, leases, pppRows, hotspotRows, traffic] = await Promise.all([
      client.systemResource().catch(() => null),
      client.command(["/ip/dhcp-server/lease/print"]).catch(() => [] as RouterOsReply[]),
      client.activePppSessions().catch(() => [] as RouterOsReply[]),
      client.activeHotspotUsers().catch(() => [] as RouterOsReply[]),
      client.interfaceTraffic().catch(() => null),
    ]);

    const normalised = [
      ...normaliseRouterOsSessions(pppRows, "pppoe"),
      ...normaliseRouterOsSessions(hotspotRows, "hotspot"),
    ];

    const pppInterfaces = new Map<string, string>();
    for (const row of pppRows) {
      if (row[".id"]) pppInterfaces.set(row[".id"], row["interface"] ?? "");
    }
    const hotspotInterfaces = new Map<string, string>();
    for (const row of hotspotRows) {
      if (row[".id"]) hotspotInterfaces.set(row[".id"], row["interface"] ?? "");
    }

    return {
      reachable: true,
      error: null,
      credentials,
      leases,
      sessions: normalised.map((session, index) => {
        const raw =
          session.accessType === "hotspot" ? hotspotRows[index] : pppRows[index];
        const id = raw?.[".id"];
        return {
          accessType: session.accessType === "hotspot" ? "hotspot" : "pppoe",
          username: session.username,
          macAddress: session.macAddress,
          ipAddress: session.ipAddress,
          uptimeSeconds: Number(session.seconds),
          bytesIn: session.bytesIn,
          bytesOut: session.bytesOut,
          interfaceName:
            (session.accessType === "hotspot"
              ? hotspotInterfaces.get(id ?? "")
              : pppInterfaces.get(id ?? "")) || null,
        };
      }),
      identity: resource
        ? {
            model: resource["board-name"] ?? resource["model"] ?? null,
            version: resource["version"] ?? null,
            uptime: resource["uptime"] ?? null,
            freeMemory: resource["free-memory"] ?? null,
            cpuLoad: resource["cpu-load"] ?? null,
          }
        : null,
      traffic,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
      credentials,
      leases: [],
      sessions: [],
      identity: null,
      traffic: null,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    client.close();
  }
}

// ---------------------------------------------------------------------------
// The subscribers
// ---------------------------------------------------------------------------

/**
 * The subscribers this operator has, in the shape the router screens
 * need.
 *
 * Every subscriber is loaded, not just the ones at this router's site,
 * because the router's site may be null and because a MAC can turn up on
 * a router that is not obviously the one serving that subscriber.
 */
async function loadSubscribers(
  tenantId: string,
): Promise<Map<string, SubscriberStub>> {
  const rows = await withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: { tenantId },
      select: {
        id: true,
        accessType: true,
        status: true,
        isTrial: true,
        trialEndsAt: true,
        currentPeriodEnd: true,
        macAddress: true,
        radiusUsername: true,
        customer: { select: { fullName: true, accountNumber: true } },
        plan: { select: { name: true } },
      },
    }),
  );

  const byId = new Map<string, SubscriberStub>();
  const byMac = new Map<string, SubscriberStub>();
  const byUsername = new Map<string, SubscriberStub>();

  for (const row of rows) {
    const stub: SubscriberStub = {
      id: row.id,
      name: row.customer.fullName,
      accountNumber: row.customer.accountNumber,
      planName: row.plan.name,
      accessType: row.accessType,
      status: row.status,
      isTrial: row.isTrial,
      trialEndsAt: row.trialEndsAt,
      currentPeriodEnd: row.currentPeriodEnd,
      macAddress: row.macAddress,
    };

    byId.set(stub.id, stub);

    const mac = normaliseMac(row.macAddress ?? undefined);
    if (mac && !byMac.has(mac)) byMac.set(mac, stub);

    const username = row.radiusUsername.toLowerCase();
    if (!byUsername.has(username)) byUsername.set(username, stub);
  }

  return byId;
}

/**
 * Find the subscriber a MAC belongs to.
 *
 * The MAC on the subscription is the MAC the subscriber last connected
 * from. It is a match, not an identity — a household with two devices
 * shares a subscriber, and the router's lease table is per device — so
 * the console says "this device belongs to" rather than pretending the
 * device IS the subscriber.
 */
export function subscriberForMac(
  subscribers: Map<string, SubscriberStub>,
  macAddress: string | null,
): SubscriberStub | null {
  const mac = normaliseMac(macAddress ?? undefined);
  if (!mac) return null;
  return subscribers.get(mac) ?? null;
}

// ---------------------------------------------------------------------------
// The clients
// ---------------------------------------------------------------------------

/**
 * The clients on a router.
 *
 * The evidence comes from three places and the order matters, because
 * the strongest evidence wins:
 *
 *   1. The router's DHCP lease table — a device that is on the network
 *      right now, with the address it holds.
 *   2. The platform's session log for this router — a device that was
 *      seen connecting through here.
 *   3. The subscriptions served from this router's site — the customers
 *      this place is meant to be serving, whether or not the platform
 *      has seen their device on this router yet.
 *
 * The third group is the weakest and is labelled as such on the screen.
 * A router that has never been reached has no leases and no sessions,
 * and without the third group its page would claim it has no customers
 * — which is a statement about the platform's knowledge, not about the
 * place.
 */
export async function routerClients(
  tenantId: string,
  routerId: string,
  live: RouterLiveState,
): Promise<RouterClient[]> {
  const router = await routerRecord(tenantId, routerId);
  if (!router) return [];

  const subscribers = await loadSubscribers(tenantId);

  const sessions = await withTenant(tenantId, (tx) =>
    tx.networkSessionLog.findMany({
      where: { tenantId, nasDeviceId: routerId },
      orderBy: { startedAt: "desc" },
      take: 500,
      select: {
        subscriberId: true,
        macAddress: true,
        ipAddress: true,
        username: true,
        startedAt: true,
      },
    }),
  );

  const observations: ClientObservation[] = [];

  // 1. The leases the router handed out.
  for (const lease of live.leases) {
    const mac = normaliseMac(
      lease["mac-address"] ?? lease["active-mac-address"] ?? undefined,
    );
    const ip = lease["address"] ?? lease["active-address"] ?? null;
    if (!mac && !ip) continue;

    observations.push({
      macAddress: mac,
      ipAddress: ip,
      hostname: lease["host-name"] ?? null,
      source: "dhcp",
    });
  }

  // 2. The sessions the platform has logged for this router.
  const seenOnThisRouter = new Set<string>();
  for (const session of sessions) {
    const mac = normaliseMac(session.macAddress ?? undefined);
    if (mac) seenOnThisRouter.add(mac);

    observations.push({
      macAddress: mac,
      ipAddress: session.ipAddress,
      source: "session",
    });
  }

  // 3. The customers this place serves.
  //
  // Only when the router belongs to a site. A router with no site has
  // no "this place" to serve, so there is nothing to fall back on.
  if (router.siteId) {
    const siteSubscribers = await withTenant(tenantId, (tx) =>
      tx.subscription.findMany({
        where: { tenantId, siteId: router.siteId },
        select: {
          id: true,
          macAddress: true,
        },
      }),
    );

    for (const subscription of siteSubscribers) {
      const mac = normaliseMac(subscription.macAddress ?? undefined);
      if (!mac) continue;
      if (seenOnThisRouter.has(mac)) continue;

      observations.push({
        macAddress: mac,
        ipAddress: null,
        source: "subscription",
      });
    }
  }

  const merged = mergeClientObservations(observations);

  // The basis of each client: the strongest evidence that put it here.
  const leaseMacs = new Set<string>();
  for (const lease of live.leases) {
    const mac = normaliseMac(
      lease["mac-address"] ?? lease["active-mac-address"] ?? undefined,
    );
    if (mac) leaseMacs.add(mac);
  }

  const clients: RouterClient[] = merged.map((client) => {
    const mac = client.macAddress;
    const clientBasis: RouterClient["basis"] = mac
      ? leaseMacs.has(mac)
        ? "lease"
        : seenOnThisRouter.has(mac)
          ? "session"
          : "site"
      : "session";

    const subscriber = subscriberForMac(subscribers, mac);

    return {
      macAddress: client.macAddress,
      ipAddresses: client.ipAddresses,
      hostnames: client.hostnames,
      basis: clientBasis,
      subscriber,
    };
  });

  // A client whose subscriber is known by a session but not by a MAC is
  // still that subscriber's device. Attach the subscriber found through
  // the session log, so the row names a person rather than a MAC.
  const sessionSubscriberByMac = new Map<string, SubscriberStub>();
  for (const session of sessions) {
    const mac = normaliseMac(session.macAddress ?? undefined);
    if (!mac || sessionSubscriberByMac.has(mac)) continue;
    const stub = session.subscriberId ? subscribers.get(session.subscriberId) : null;
    if (stub) sessionSubscriberByMac.set(mac, stub);
  }

  for (const client of clients) {
    if (client.subscriber) continue;
    const stub = client.macAddress
      ? sessionSubscriberByMac.get(client.macAddress)
      : null;
    if (stub) client.subscriber = stub;
  }

  return clients;
}

// ---------------------------------------------------------------------------
// The connections
// ---------------------------------------------------------------------------

/**
 * The connections on a router, and the state of each one.
 *
 * A live session from the router is the authority on "who is connected".
 * When the router cannot be reached, the platform's own session log is
 * the only record there is, and the row says so.
 */
export async function routerConnections(
  tenantId: string,
  routerId: string,
  live: RouterLiveState,
  clients: RouterClient[],
): Promise<RouterConnection[]> {
  const subscribers = await loadSubscribers(tenantId);
  const now = new Date();

  const recorded = await withTenant(tenantId, (tx) =>
    tx.networkSessionLog.findMany({
      where: { tenantId, nasDeviceId: routerId, endedAt: null },
      orderBy: { startedAt: "desc" },
      take: 500,
      select: {
        subscriberId: true,
        username: true,
        macAddress: true,
        ipAddress: true,
        accessType: true,
        bytesIn: true,
        bytesOut: true,
        seconds: true,
        sessionKey: true,
        startedAt: true,
        createdAt: true,
      },
    }),
  );

  const connections: RouterConnection[] = [];

  // The sessions the router is reporting right now.
  for (const session of live.sessions) {
    const mac = normaliseMac(session.macAddress ?? undefined);
    const subscriber =
      subscriberForMac(subscribers, session.macAddress) ??
      (session.username
        ? subscribers.get(session.username.toLowerCase()) ?? null
        : null);

    const expired = subscriber
      ? entitlementHasEnded(
          {
            status: subscriber.status,
            isTrial: subscriber.isTrial,
            trialEndsAt: subscriber.trialEndsAt,
            currentPeriodEnd: subscriber.currentPeriodEnd,
          },
          now,
        )
      : false;

    connections.push({
      key: `live:${mac ?? session.ipAddress ?? session.username ?? connections.length}`,
      state: classifyConnection({ live: true, expired }),
      subscriber,
      macAddress: mac,
      ipAddress: session.ipAddress,
      interfaceName: session.interfaceName,
      uptimeSeconds: session.uptimeSeconds,
      lastSeenAt: now,
      accessType: session.accessType,
      bytesIn: session.bytesIn,
      bytesOut: session.bytesOut,
      source: "routeros",
    });
  }

  // The sessions the platform recorded earlier, used when the router did
  // not answer. A row with no end time is the platform's record of an
  // open session.
  if (!live.reachable) {
    for (const session of recorded) {
      const mac = normaliseMac(session.macAddress ?? undefined);
      const subscriber = session.subscriberId
        ? subscribers.get(session.subscriberId) ?? null
        : null;

      const expired = subscriber
        ? entitlementHasEnded(
            {
              status: subscriber.status,
              isTrial: subscriber.isTrial,
              trialEndsAt: subscriber.trialEndsAt,
              currentPeriodEnd: subscriber.currentPeriodEnd,
            },
            now,
          )
        : false;

      connections.push({
        key: `recorded:${session.sessionKey ?? `${mac}-${session.startedAt.toISOString()}`}`,
        state: classifyConnection({ live: true, expired }),
        subscriber,
        macAddress: mac,
        ipAddress: session.ipAddress,
        interfaceName: null,
        uptimeSeconds: Number(session.seconds),
        lastSeenAt: session.createdAt ?? session.startedAt,
        accessType: session.accessType,
        bytesIn: session.bytesIn,
        bytesOut: session.bytesOut,
        source: "recorded",
      });
    }
  }

  // Every client that is known but has no session is offline. This is
  // the third state, and it is the one that cannot be read off the
  // router at all — a router lists who is connected, never who is not.
  for (const client of clients) {
    const already = connections.some(
      (connection) =>
        connection.macAddress !== null &&
        connection.macAddress === client.macAddress,
    );
    if (already) continue;

    const expired = client.subscriber
      ? entitlementHasEnded(
          {
            status: client.subscriber.status,
            isTrial: client.subscriber.isTrial,
            trialEndsAt: client.subscriber.trialEndsAt,
            currentPeriodEnd: client.subscriber.currentPeriodEnd,
          },
          now,
        )
      : false;

    connections.push({
      key: `client:${client.macAddress ?? client.ipAddresses[0] ?? "unknown"}`,
      state: classifyConnection({ live: false, expired }),
      subscriber: client.subscriber,
      macAddress: client.macAddress,
      ipAddress: client.ipAddresses[0] ?? null,
      interfaceName: null,
      uptimeSeconds: null,
      lastSeenAt: null,
      accessType: client.subscriber?.accessType ?? null,
      bytesIn: 0n,
      bytesOut: 0n,
      source: "known",
    });
  }

  // Online first, then expired, then offline — because the two states
  // that need a human are the ones the operator is looking for.
  const order: Record<ConnectionState, number> = {
    expired: 0,
    online: 1,
    offline: 2,
  };

  connections.sort((a, b) => {
    const byState = order[a.state] - order[b.state];
    if (byState !== 0) return byState;
    const aName = a.subscriber?.name ?? "";
    const bName = b.subscriber?.name ?? "";
    return aName.localeCompare(bName);
  });

  return connections;
}

// ---------------------------------------------------------------------------
// The whole thing
// ---------------------------------------------------------------------------

/**
 * Everything the router page shows.
 *
 * The order of the reads is deliberate: the database first, so the page
 * has its shape even if the router read is slow or fails, and the
 * router second, so the router can only ever ADD to the page.
 */
export async function routerDetail(
  tenantId: string,
  routerId: string,
): Promise<RouterDetail | null> {
  const router = await routerRecord(tenantId, routerId);
  if (!router) return null;

  const live = await readRouterLive(tenantId, routerId);
  const clients = await routerClients(tenantId, routerId, live);
  const connections = await routerConnections(tenantId, routerId, live, clients);

  return {
    router,
    clients,
    connections,
    counts: summariseConnections(connections.map((c) => c.state)),
    live,
  };
}
