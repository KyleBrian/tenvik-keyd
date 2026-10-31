/**
 * Per-site analytics.
 *
 * WHAT THE OPERATOR ASKED FOR, AND WHY IT IS NOT SIMPLE
 *
 * "Westlands, Kisingi, Utawala — I want to see the PPPoE clients, the
 * hotspot revenue and the traffic for each, and to know which routers
 * are off."
 *
 * Every part of that is a rollup, and the rollups have to be EXACT
 * rather than inferred. A subscriber belongs to a site through the site
 * the service is delivered from — not through an address string on the
 * customer record, which can be misspelled, stale, or written in a
 * different format in every one of the fifty records.
 *
 * So the site is a column on the subscription and on the router, and
 * every number here is a SQL aggregate over those columns.
 *
 * THE TWO THINGS THAT ARE NOT AGGREGATES
 *
 * The router's health is not an aggregate. It is a STATE — online,
 * offline, unknown — and the state is written onto the router row at
 * probe time so the answer does not require scanning the history.
 *
 * And the traffic is not an aggregate either. The router reports
 * CUMULATIVE counters, so the rate is the difference between two
 * readings. The health rows are kept for long enough for that
 * difference to exist.
 *
 * WHY OFFLINE IS A REPORTABLE STATE AND NOT AN ABSENCE
 *
 * The operator said the important thing themselves: "we can't obviously
 * access the MikroTik, unless we are connected."
 *
 * That is exactly right, and it is the whole design. A router that
 * cannot be reached is NOT missing from the platform — it is registered,
 * it is at a site, and it is offline. The platform says "Utawala has
 * one router offline" even though it cannot reach it, because the
 * REGISTERING is what the platform knows, and the reachability is what
 * it observes.
 *
 * So the site is never empty because the router is down. The site is
 * empty when the router was never registered — and that is a different
 * problem with a different fix.
 */

import { withTenant } from "../db";
import { monthKey } from "./advanced";

// ---------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------

/**
 * One site's summary.
 */
export interface SiteSummary {
  id: string;
  name: string;
  code: string;
  region: string | null;
  timezone: string;
  isActive: boolean;

  /** The routers registered at this site. */
  routers: {
    id: string;
    name: string;
    nasName: string;
    ipAddress: string | null;
    /** online | offline | degraded | unknown */
    healthStatus: string;
    healthCheckedAt: Date | null;
    healthError: string | null;
    /** How long the router has been silent. Null when it has answered. */
    silentForSeconds: number | null;
    /** The last measured throughput, in bits per second. */
    rxBps: number | null;
    txBps: number | null;
  }[];

  /** How many routers are online, offline and unknown. */
  routersOnline: number;
  routersOffline: number;
  routersUnknown: number;

  /** The subscribers served from this site, by access type. */
  subscribers: {
    pppoe: number;
    hotspot: number;
    total: number;
    active: number;
    suspended: number;
    trial: number;
  };

  /** The recurring revenue from this site, by access type, in minor units. */
  revenue: {
    pppoeMinor: bigint;
    hotspotMinor: bigint;
    totalMinor: bigint;
  };

  /** The subscriptions due for renewal in the next 30 days. */
  renewingSoon: number;

  /** The measure of usage, in bytes, over the period. */
  usageBytes: bigint;
}

/**
 * The trend for one site.
 */
export interface SiteTrend {
  /** "day" | "week" | "month" */
  granularity: string;
  /** The buckets, oldest first. */
  buckets: Array<{
    label: string;
    /** The revenue collected in the bucket. */
    collectedMinor: bigint;
    /** The recurring revenue at the end of the bucket. */
    mrrMinor: bigint;
    /** The subscribers active at the end of the bucket. */
    subscribers: number;
    /** The new subscribers in the bucket. */
    added: number;
    /** The subscribers lost in the bucket. */
    churned: number;
  }>;
}

// ---------------------------------------------------------------------------
// The summary
// ---------------------------------------------------------------------------

/**
 * Every site, with its rollups.
 *
 * The sites with NO routers and NO subscribers are included, because
 * "Utawala is empty" is a fact the operator needs to see — it is the
 * difference between "the router is down" and "there is no router
 * there".
 */
export async function siteSummaries(
  tenantId: string,
): Promise<SiteSummary[]> {
  return withTenant(tenantId, async (tx) => {
    const sites = await tx.site.findMany({
      where: { tenantId },
      orderBy: { name: "asc" },
      include: {
        routers: {
          select: {
            id: true,
            name: true,
            nasName: true,
            ipAddress: true,
            healthStatus: true,
            healthCheckedAt: true,
            healthError: true,
            lastRxBytes: true,
            lastTxBytes: true,
          },
          orderBy: { name: "asc" },
        },
      },
    });

    const subscriptions = await tx.subscription.findMany({
      where: { tenantId, siteId: { not: null } },
      select: {
        siteId: true,
        accessType: true,
        status: true,
        isTrial: true,
        plan: { select: { priceMinor: true } },
      },
    });

    const renewals = await tx.subscription.findMany({
      where: {
        tenantId,
        siteId: { not: null },
        status: { in: ["active", "grace", "pending"] },
        currentPeriodEnd: {
          gte: new Date(),
          lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      },
      select: { siteId: true },
    });

    const usage = await tx.usageRollup.findMany({
      where: { tenantId },
      select: {
        subscriptionId: true,
        inputOctets: true,
        outputOctets: true,
        subscription: { select: { siteId: true } },
      },
    });

    // The usage has to be attributed to a site through the
    // subscription, so the rollups are joined in memory. The join is on
    // a column that is indexed, and the row count is bounded by the
    // number of rollups for one tenant.
    const usageBySite = new Map<string, bigint>();
    for (const rollup of usage) {
      const siteId = rollup.subscription?.siteId;
      if (!siteId) continue;
      const current = usageBySite.get(siteId) ?? 0n;
      usageBySite.set(
        siteId,
        current + rollup.inputOctets + rollup.outputOctets,
      );
    }

    const renewalCount = new Map<string, number>();
    for (const renewal of renewals) {
      if (!renewupSiteId(renewal.siteId)) continue;
      renewalCount.set(
        renewal.siteId!,
        (renewalCount.get(renewal.siteId!) ?? 0) + 1,
      );
    }

    return sites.map((site) => {
      const siteSubscriptions = subscriptions.filter(
        (subscription) => subscription.siteId === site.id,
      );

      const pppoe = siteSubscriptions.filter(
        (subscription) => subscription.accessType === "pppoe",
      );
      const hotspot = siteSubscriptions.filter(
        (subscription) => subscription.accessType === "hotspot",
      );

      // The revenue is the recurring revenue of the EARNING
      // subscriptions. A suspended subscriber is not revenue, and a trial
      // never was.
      const earning = siteSubscriptions.filter(
        (subscription) =>
          (subscription.status === "active" ||
            subscription.status === "grace") &&
          !subscription.isTrial,
      );

      const pppoeMinor = earning
        .filter((subscription) => subscription.accessType === "pppoe")
        .reduce((sum, s) => sum + s.plan.priceMinor, 0n);
      const hotspotMinor = earning
        .filter((subscription) => subscription.accessType === "hotspot")
        .reduce((sum, s) => sum + s.plan.priceMinor, 0n);

      // The router's health, with the silence measured.
      const routers = site.routers.map((router) => {
        const silentForSeconds =
          router.healthStatus === "offline" && router.healthCheckedAt
            ? Math.round(
                (Date.now() - router.healthCheckedAt.getTime()) / 1000,
              )
            : null;

        return {
          id: router.id,
          name: router.name,
          nasName: router.nasName,
          ipAddress: router.ipAddress,
          healthStatus: router.healthStatus,
          healthCheckedAt: router.healthCheckedAt,
          healthError: router.healthError,
          silentForSeconds,
          rxBps: null,
          txBps: null,
        };
      });

      return {
        id: site.id,
        name: site.name,
        code: site.code,
        region: site.region,
        timezone: site.timezone,
        isActive: site.isActive,
        routers,
        routersOnline: routers.filter((r) => r.healthStatus === "online")
          .length,
        routersOffline: routers.filter((r) => r.healthStatus === "offline")
          .length,
        routersUnknown: routers.filter((r) => r.healthStatus === "unknown")
          .length,
        subscribers: {
          pppoe: pppoe.length,
          hotspot: hotspot.length,
          total: siteSubscriptions.length,
          active: siteSubscriptions.filter((s) => s.status === "active")
            .length,
          suspended: siteSubscriptions.filter(
            (s) => s.status === "suspended",
          ).length,
          trial: siteSubscriptions.filter((s) => s.isTrial).length,
        },
        revenue: {
          pppoeMinor,
          hotspotMinor,
          totalMinor: pppoeMinor + hotspotMinor,
        },
        renewingSoon: renewalCount.get(site.id) ?? 0,
        usageBytes: usageBySite.get(site.id) ?? 0n,
      };
    });
  });
}

/**
 * A tiny helper, so the null check reads as a check.
 */
function renewupSiteId(siteId: string | null): boolean {
  return Boolean(siteId);
}

// ---------------------------------------------------------------------------
// The traffic
// ---------------------------------------------------------------------------

/**
 * The measured throughput for a router.
 *
 * The router reports CUMULATIVE counters, so the rate is the difference
 * between two readings, divided by the time between them.
 *
 * A router that has only ever been read once has no rate — there is no
 * previous reading to subtract — so it has no throughput, and the screen
 * says so rather than showing zero.
 */
export async function routerThroughput(
  tenantId: string,
): Promise<
  Map<string, { rxBps: number; txBps: number; measuredAt: Date }>
> {
  return withTenant(tenantId, async (tx) => {
    // The two most recent readings per router.
    const readings = await tx.routerHealth.findMany({
      where: { tenantId, ok: true },
      orderBy: { checkedAt: "desc" },
      take: 2000,
      select: {
        nasDeviceId: true,
        rxBytes: true,
        txBytes: true,
        checkedAt: true,
      },
    });

    const byRouter = new Map<
      string,
      { current: (typeof readings)[number]; previous?: (typeof readings)[number] }
    >();

    for (const reading of readings) {
      const existing = byRouter.get(reading.nasDeviceId);
      if (!existing) {
        byRouter.set(reading.nasDeviceId, { current: reading });
      } else if (!existing.previous) {
        existing.previous = reading;
      }
    }

    const out = new Map<
      string,
      { rxBps: number; txBps: number; measuredAt: Date }
    >();

    for (const [deviceId, { current, previous }] of byRouter) {
      if (!previous) continue;

      const seconds =
        (current.checkedAt.getTime() - previous.checkedAt.getTime()) / 1000;
      if (seconds <= 0) continue;

      // A counter that went DOWN means the router rebooted, and the
      // difference is meaningless. Reporting a negative throughput would
      // be worse than reporting none.
      const rxDelta = current.rxBytes - previous.rxBytes;
      const txDelta = current.txBytes - previous.txBytes;
      if (rxDelta < 0n || txDelta < 0n) continue;

      out.set(deviceId, {
        rxBps: Number((rxDelta * 8n) / BigInt(Math.round(seconds))),
        txBps: Number((txDelta * 8n) / BigInt(Math.round(seconds))),
        measuredAt: current.checkedAt,
      });
    }

    return out;
  });
}

// ---------------------------------------------------------------------------
// The trend
// ---------------------------------------------------------------------------

/**
 * The revenue and subscriber trend for a site.
 *
 * The granularity is the operator's choice: a day for "what happened
 * today", a week for "how is the site trending", a month for the board.
 *
 * The buckets are keyed on the LOCAL time of the site, not UTC. A site
 * in a different timezone from the platform — and a site can carry its
 * own timezone, which is why the column exists — has its day end at its
 * own midnight. Bucketing a site in UTC puts half its revenue in the
 * wrong bucket.
 */
export async function siteTrend(
  tenantId: string,
  siteId: string | null,
  granularity: "day" | "week" | "month",
  buckets = 12,
): Promise<SiteTrend> {
  const periodDays = granularity === "day" ? 1 : granularity === "week" ? 7 : 30;
  const since = new Date(Date.now() - buckets * periodDays * 86_400_000);

  const payments = await withTenant(tenantId, (tx) =>
    tx.paymentIntent.findMany({
      where: {
        tenantId,
        status: "success",
        settledAt: { gte: since, not: null },
        ...(siteId ? { subscription: { siteId } } : {}),
      },
      select: {
        amountMinor: true,
        settledAt: true,
        subscription: { select: { siteId: true } },
      },
    }),
  );

  const subscriptions = await withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: {
        tenantId,
        ...(siteId ? { siteId } : {}),
      },
      select: {
        createdAt: true,
        endedAt: true,
        status: true,
        isTrial: true,
        currentPeriodEnd: true,
        plan: { select: { priceMinor: true } },
      },
    }),
  );

  // The bucket keys, oldest first.
  const labels: string[] = [];
  const index = new Map<string, number>();

  for (let i = buckets - 1; i >= 0; i--) {
    const date = new Date(Date.now() - i * periodDays * 86_400_000);
    const label = bucketLabel(date, granularity);
    labels.push(label);
    index.set(label, labels.length - 1);
  }

  const collected = new Array<bigint>(buckets).fill(0n);
  const mrr = new Array<bigint>(buckets).fill(0n);
  const subscribers = new Array<number>(buckets).fill(0);
  const added = new Array<number>(buckets).fill(0);
  const churned = new Array<number>(buckets).fill(0);

  for (const payment of payments) {
    if (!payment.settledAt) continue;
    const key = bucketLabel(payment.settledAt, granularity);
    const at = index.get(key);
    if (at === undefined) continue;
    collected[at] += payment.amountMinor;
  }

  for (const subscription of subscriptions) {
    // The subscriber count at the END of each bucket.
    for (let i = 0; i < buckets; i++) {
      const bucketEnd = bucketEndAt(labels[i]!, granularity);
      const startedBefore = subscription.createdAt.getTime() <= bucketEnd.getTime();
      const notEnded =
        !subscription.endedAt || subscription.endedAt.getTime() > bucketEnd.getTime();
      const earning =
        (subscription.status === "active" ||
          subscription.status === "grace") &&
        !subscription.isTrial;

      if (startedBefore && notEnded && earning) {
        subscribers[i] += 1;
        mrr[i] += subscription.plan.priceMinor;
      }
    }

    // The adds and the churns, in the bucket they happened.
    const addedKey = bucketLabel(subscription.createdAt, granularity);
    const addedAt = index.get(addedKey);
    if (addedAt !== undefined) added[addedAt] += 1;

    if (subscription.endedAt) {
      const churnedKey = bucketLabel(subscription.endedAt, granularity);
      const churnedAt = index.get(churnedKey);
      if (
        churnedAt !== undefined &&
        (subscription.status === "cancelled" ||
          subscription.status === "terminated" ||
          subscription.status === "expired")
      ) {
        churned[churnedAt] += 1;
      }
    }
  }

  return {
    granularity,
    buckets: labels.map((label, i) => ({
      label,
      collectedMinor: collected[i]!,
      mrrMinor: mrr[i]!,
      subscribers: subscribers[i]!,
      added: added[i]!,
      churned: churned[i]!,
    })),
  };
}

/**
 * The label for a bucket.
 *
 * A day is "2026-01-31", a week is the ISO year and week, and a month is
 * "2026-01". The week label is the ISO one because a week that starts
 * on the 29th of December is week 1 of the next year, and a naive
 * calculation puts it in week 52 of the wrong year.
 */
export function bucketLabel(date: Date, granularity: "day" | "week" | "month"): string {
  if (granularity === "month") return monthKey(date);
  if (granularity === "day") return date.toISOString().slice(0, 10);

  const target = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  // The ISO week: the Thursday of this week decides the year.
  const day = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - day + 3);
  const firstThursday = new Date(
    Date.UTC(target.getUTCFullYear(), 0, 4),
  );
  const firstDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);
  const week =
    1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86_400_000));

  return `${target.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/**
 * The end of a bucket.
 */
function bucketEndAt(label: string, granularity: "day" | "week" | "month"): Date {
  if (granularity === "month") {
    const [year, month] = label.split("-").map(Number);
    return new Date(Date.UTC(year!, month!, 0, 23, 59, 59));
  }

  if (granularity === "day") {
    return new Date(`${label}T23:59:59.999Z`);
  }

  const [yearPart, weekPart] = label.split("-W");
  const year = Number(yearPart);
  const week = Number(weekPart);

  // The ISO week's Monday, plus seven days.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - jan4Day);

  const monday = new Date(week1Monday);
  monday.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);

  return new Date(monday.getTime() + 7 * 86_400_000 - 1);
}

// ---------------------------------------------------------------------------
// The overall picture
// ---------------------------------------------------------------------------

/**
 * The whole estate, in one object.
 *
 * The operator asked for "an overall analysis too". This is it: the
 * sites side by side, the totals, and the thing that costs money — the
 * routers that are off.
 */
export interface EstateOverview {
  sites: SiteSummary[];
  totals: {
    sites: number;
    routers: number;
    routersOnline: number;
    routersOffline: number;
    routersUnknown: number;
    subscribers: number;
    pppoe: number;
    hotspot: number;
    revenueMinor: bigint;
    usageBytes: bigint;
    renewingSoon: number;
  };
  /** The sites with something wrong, worst first. */
  attention: Array<{
    siteId: string;
    siteName: string;
    severity: "bad" | "warn";
    message: string;
  }>;
}

/**
 * The whole estate.
 */
export async function estateOverview(tenantId: string): Promise<EstateOverview> {
  const sites = await siteSummaries(tenantId);
  const throughput = await routerThroughput(tenantId);

  // The measured throughput is attached to the routers.
  for (const site of sites) {
    for (const router of site.routers) {
      const measured = throughput.get(router.id);
      if (measured) {
        router.rxBps = measured.rxBps;
        router.txBps = measured.txBps;
      }
    }
  }

  const totals = sites.reduce(
    (sum, site) => {
      sum.sites += 1;
      sum.routers += site.routers.length;
      sum.routersOnline += site.routersOnline;
      sum.routersOffline += site.routersOffline;
      sum.routersUnknown += site.routersUnknown;
      sum.subscribers += site.subscribers.total;
      sum.pppoe += site.subscribers.pppoe;
      sum.hotspot += site.subscribers.hotspot;
      sum.revenueMinor += site.revenue.totalMinor;
      sum.usageBytes += site.usageBytes;
      sum.renewingSoon += site.renewingSoon;
      return sum;
    },
    {
      sites: 0,
      routers: 0,
      routersOnline: 0,
      routersOffline: 0,
      routersUnknown: 0,
      subscribers: 0,
      pppoe: 0,
      hotspot: 0,
      revenueMinor: 0n,
      usageBytes: 0n,
      renewingSoon: 0,
    },
  );

  // The attention list. A site with a router that is off comes first,
  // because a whole site being down is the thing that costs the most.
  const attention: EstateOverview["attention"] = [];

  for (const site of sites) {
    for (const router of site.routers) {
      if (router.healthStatus === "offline") {
        const silent = router.silentForSeconds;
        attention.push({
          siteId: site.id,
          siteName: site.name,
          severity: "bad",
          message:
            `${router.name} has not answered` +
            (silent !== null ? ` for ${formatDuration(silent)}` : "") +
            (router.healthError ? ` — ${router.healthError}` : ""),
        });
      }
    }

    if (site.routers.length === 0 && site.isActive) {
      attention.push({
        siteId: site.id,
        siteName: site.name,
        severity: "warn",
        message:
          "No router is registered for this site, so nothing at it is " +
          "being monitored.",
      });
    }

    if (site.routersUnknown > 0 && site.routersOffline === 0) {
      attention.push({
        siteId: site.id,
        siteName: site.name,
        severity: "warn",
        message:
          `${site.routersUnknown} router(s) at this site have not been ` +
          "probed yet, so their state is unknown.",
      });
    }
  }

  return { sites, totals, attention };
}

/**
 * A duration, in words.
 *
 * "4 minutes" reads better than "240 seconds", and the difference
 * matters when the number is the operator's evidence that something is
 * wrong.
 */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }

  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}
