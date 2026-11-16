/**
 * The network as a tree of places.
 *
 * WHAT THE OPERATOR ASKED FOR
 *
 * "10.44.56.72 — which town is that?" The platform could answer that in
 * principle: the router has a site, and the site has a name. What it
 * could not do was SHOW it, because the network screen listed routers
 * flat, with no place attached to them. An address in a column of
 * addresses is meaningless to a person who is thinking in towns.
 *
 * So the network screen is now a tree: a place, and the routers under
 * it, and every line that mentions a router's address also names the
 * place it serves.
 *
 * WHY THE SUBSCRIBER COUNT ON A ROUTER IS SOMETIMES THE PLACE'S COUNT
 *
 * The platform's billing model attributes a subscriber to a SITE, not to
 * a router. That is deliberate — a subscriber is served from a place,
 * and the place is what the revenue belongs to — but it means a router
 * has no subscriber list of its own in the database.
 *
 * So the count on a router row is computed from what the platform has
 * actually SEEN on that router: the MAC addresses in its session log,
 * matched against the MAC on each subscription. When that number is
 * zero — because the router has never been polled, or because nobody
 * has connected through it since — the row falls back to the place's
 * count and SAYS SO.
 *
 * The alternative is a screen that says "0 subscribers" next to a place
 * with seven, which is a statement about the platform's knowledge
 * dressed up as a statement about the place.
 */

import { withTenant } from "@/lib/db";
import { siteSummaries, type SiteSummary } from "@/lib/analytics/sites";
import { normaliseMac } from "./session-log";

/** One router, in the tree. */
export interface TreeRouter {
  id: string;
  name: string;
  nasName: string;
  ipAddress: string | null;
  siteId: string | null;
  /** The place this router serves, and its name. */
  siteName: string | null;
  siteCode: string | null;
  wiringStatus: string;
  lastVerifiedAt: Date | null;
  healthStatus: string;
  healthCheckedAt: Date | null;
  healthError: string | null;
  /** How many subscribers are counted on this router. */
  subscribers: number;
  /** The recurring revenue of those subscribers, in minor units. */
  revenueMinor: bigint;
  /**
   * Where the count came from:
   *
   *   router  the platform has seen these subscribers on this router
   *   site    the count is the place's, because nothing has been seen on
   *           this router yet
   */
  basis: "router" | "site";
}

/** One place, with the routers under it. */
export interface TreeSite {
  id: string;
  name: string;
  code: string;
  region: string | null;
  address: string | null;
  routers: TreeRouter[];
  routersOnline: number;
  routersOffline: number;
  routersUnknown: number;
  /** The subscribers served from this place. */
  subscribers: number;
  /** The recurring revenue from this place, in minor units. */
  revenueMinor: bigint;
  /** The traffic through this place, in bytes. */
  usageBytes: bigint;
}

/** The whole tree. */
export interface NetworkTree {
  sites: TreeSite[];
  /** The routers that are not attached to any place. */
  unattached: TreeRouter[];
  totals: {
    places: number;
    routers: number;
    routersOnline: number;
    routersOffline: number;
    routersUnknown: number;
    subscribers: number;
    revenueMinor: bigint;
  };
}

/**
 * Build the tree.
 */
export async function networkTree(tenantId: string): Promise<NetworkTree> {
  const summaries: SiteSummary[] = await siteSummaries(tenantId);

  const routers = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        nasName: true,
        ipAddress: true,
        siteId: true,
        wiringStatus: true,
        lastVerifiedAt: true,
        healthStatus: true,
        healthCheckedAt: true,
        healthError: true,
      },
    }),
  );

  // The MAC addresses the platform has seen on each router, and the
  // subscribers they belong to.
  const sessions = await withTenant(tenantId, (tx) =>
    tx.networkSessionLog.findMany({
      where: { tenantId },
      orderBy: { startedAt: "desc" },
      take: 5000,
      select: {
        nasDeviceId: true,
        macAddress: true,
        subscriberId: true,
      },
    }),
  );

  const macsByRouter = new Map<string, Set<string>>();
  const subscribersByRouter = new Map<string, Set<string>>();

  for (const session of sessions) {
    if (!session.nasDeviceId) continue;

    const mac = normaliseMac(session.macAddress ?? undefined);
    if (mac) {
      const set = macsByRouter.get(session.nasDeviceId) ?? new Set<string>();
      set.add(mac);
      macsByRouter.set(session.nasDeviceId, set);
    }

    if (session.subscriberId) {
      const set =
        subscribersByRouter.get(session.nasDeviceId) ?? new Set<string>();
      set.add(session.subscriberId);
      subscribersByRouter.set(session.nasDeviceId, set);
    }
  }

  // The subscriptions, with the money they are worth.
  const subscriptions = await withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: { tenantId },
      select: {
        id: true,
        siteId: true,
        macAddress: true,
        status: true,
        isTrial: true,
        plan: { select: { priceMinor: true } },
      },
    }),
  );

  const subscriptionById = new Map(subscriptions.map((s) => [s.id, s]));

  const earning = (s: (typeof subscriptions)[number]) =>
    (s.status === "active" || s.status === "grace") && !s.isTrial;

  const revenueOf = (ids: Iterable<string>): bigint => {
    let total = 0n;
    for (const id of ids) {
      const subscription = subscriptionById.get(id);
      if (subscription && earning(subscription)) {
        total += subscription.plan.priceMinor;
      }
    }
    return total;
  };

  // The subscribers at each place.
  const subscribersBySite = new Map<string, string[]>();
  for (const subscription of subscriptions) {
    if (!subscription.siteId) continue;
    const list = subscribersBySite.get(subscription.siteId) ?? [];
    list.push(subscription.id);
    subscribersBySite.set(subscription.siteId, list);
  }

  // A router's subscribers: the ones the platform has seen on it,
  // matched by MAC, and — when nothing has been seen — the ones the
  // place serves.
  const routerSubscribers = new Map<string, { ids: string[]; basis: "router" | "site" }>();

  for (const router of routers) {
    const seen = subscribersByRouter.get(router.id) ?? new Set<string>();

    // The MAC match catches the subscriber even when the session log
    // has no subscriber id on it.
    const macs = macsByRouter.get(router.id) ?? new Set<string>();
    const byMac = subscriptions
      .filter((subscription) => {
        const mac = normaliseMac(subscription.macAddress ?? undefined);
        return mac !== null && macs.has(mac);
      })
      .map((subscription) => subscription.id);

    const ids = [...new Set([...seen, ...byMac])];

    if (ids.length > 0) {
      routerSubscribers.set(router.id, { ids, basis: "router" });
      continue;
    }

    const atSite = router.siteId
      ? (subscribersBySite.get(router.siteId) ?? [])
      : [];

    routerSubscribers.set(router.id, {
      ids: atSite,
      basis: atSite.length > 0 ? "site" : "router",
    });
  }

  const siteById = new Map(summaries.map((site) => [site.id, site]));

  // The addresses, which the site summary does not carry. They are read
  // here rather than added to the summary because the summary is a
  // shared shape and this is the only screen that shows them.
  const addresses = await withTenant(tenantId, (tx) =>
    tx.site.findMany({
      where: { tenantId },
      select: { id: true, address: true },
    }),
  );
  const addressById = new Map(addresses.map((site) => [site.id, site.address]));

  const toTreeRouter = (router: (typeof routers)[number]): TreeRouter => {
    const site = router.siteId ? (siteById.get(router.siteId) ?? null) : null;
    const attribution = routerSubscribers.get(router.id) ?? {
      ids: [] as string[],
      basis: "router" as const,
    };

    return {
      id: router.id,
      name: router.name,
      nasName: router.nasName,
      ipAddress: router.ipAddress,
      siteId: router.siteId,
      siteName: site?.name ?? null,
      siteCode: site?.code ?? null,
      wiringStatus: router.wiringStatus,
      lastVerifiedAt: router.lastVerifiedAt,
      healthStatus: router.healthStatus,
      healthCheckedAt: router.healthCheckedAt,
      healthError: router.healthError,
      subscribers: attribution.ids.length,
      revenueMinor: revenueOf(attribution.ids),
      basis: attribution.basis,
    };
  };

  const sites: TreeSite[] = summaries.map((site) => {
    const siteRouters = routers
      .filter((router) => router.siteId === site.id)
      .map(toTreeRouter);

    return {
      id: site.id,
      name: site.name,
      code: site.code,
      region: site.region,
      address: addressById.get(site.id) ?? null,
      routers: siteRouters,
      routersOnline: site.routersOnline,
      routersOffline: site.routersOffline,
      routersUnknown: site.routersUnknown,
      subscribers: site.subscribers.total,
      revenueMinor: site.revenue.totalMinor,
      usageBytes: site.usageBytes,
    };
  });

  const unattached = routers
    .filter((router) => !router.siteId)
    .map(toTreeRouter);

  const totals = {
    places: sites.length,
    routers: routers.length,
    routersOnline: 0,
    routersOffline: 0,
    routersUnknown: 0,
    subscribers: 0,
    revenueMinor: 0n,
  };

  for (const site of sites) {
    totals.routersOnline += site.routersOnline;
    totals.routersOffline += site.routersOffline;
    totals.routersUnknown += site.routersUnknown;
    totals.subscribers += site.subscribers;
    totals.revenueMinor += site.revenueMinor;
  }

  return { sites, unattached, totals };
}
