/**
 * The advanced reports.
 *
 * WHY A SEPARATE MODULE
 *
 * The dashboard's analytics are current-state snapshots: one number over
 * one table. These are the questions that need a window, a boundary and a
 * cohort — "who joined in March and are they still here", "how much of the
 * cap do people actually use", "did the dunning recover the money or just
 * send the messages".
 *
 * The arithmetic lives in lib/analytics/advanced.ts and is pure: it takes
 * rows and returns numbers, with no database in it. That is what makes it
 * testable, and the arithmetic is the part that is easy to get wrong — a
 * churn rate of 4% and one of 11% differ by the boundary, and the boundary
 * is invisible unless somebody says which one it uses.
 *
 * So this module does the reading and the shaping, and the pure module does
 * the maths. Nothing here decides a boundary; it passes the rows and lets
 * the pure functions decide.
 *
 * EVERY NUMBER IS A COUNT OF SOMETHING
 *
 * There are no estimates in this file. Where a figure cannot be computed
 * from the rows — the acquisition cost behind a payback period, for
 * instance — the pure module returns null and the page says "not tracked"
 * rather than showing a zero that means nothing.
 */

import { withTenant } from "./db";
import type { StaffSession } from "./auth";
import {
  cohortTable,
  churnSeries,
  forecastMrr,
  lifetimeValue,
  dunningEffectiveness,
  usageDistribution,
  monthKey,
  type CohortRow,
  type CohortSubscription,
  type ChurnResult,
  type ForecastPoint,
  type LifetimeValue,
  type UsageDistribution,
} from "./analytics/advanced";
import { planEconomics, type PlanEconomics } from "./console/insights";

/** How far back the network figures reach. */
export const NETWORK_WINDOW_DAYS = 30;

/** How many months the cohort and churn tables cover. */
export const COHORT_MONTHS = 12;

export interface PlanRetention {
  plan: string;
  subscribers: number;
  /** How many of them are still earning. */
  retained: number;
  retentionPercent: number;
  arpuMinor: bigint;
}

export interface NetworkAccessType {
  accessType: string;
  subscribers: number;
  sessions: number;
  bytes: bigint;
}

export interface NetworkSite {
  site: string;
  subscribers: number;
  sessions: number;
  bytes: bigint;
}

export interface NetworkUtilisation {
  windowDays: number;
  from: Date;
  sessions: number;
  /** How many different subscribers were seen on the network. */
  subscribersSeen: number;
  bytesIn: bigint;
  bytesOut: bigint;
  totalBytes: bigint;
  averageSessionSeconds: number;
  byAccessType: NetworkAccessType[];
  bySite: NetworkSite[];
}

export interface DunningSummary {
  actions: number;
  recoveredMinor: bigint;
  writtenOffMinor: bigint;
  recoveryRatePercent: number;
  /** The individual actions, newest first. */
  records: Array<{
    action: string;
    channel: string;
    outcome: string;
    amountMinor: bigint;
    sentAt: Date;
    recovered: boolean;
    customerName: string | null;
  }>;
}

export interface AdvancedReports {
  cohorts: CohortRow[];
  churn: Array<ChurnResult & { month: string }>;
  lifetime: LifetimeValue;
  forecast: ForecastPoint[];
  planEconomics: PlanEconomics[];
  planRetention: PlanRetention[];
  network: NetworkUtilisation;
  dunning: DunningSummary;
  usage: UsageDistribution[];
  /** How many subscriptions the figures are built from. */
  subscriptions: number;
}

/**
 * Everything the advanced reports need, in one tenant-scoped read.
 *
 * One read because the panels are asked for together and answered
 * together: the cohort table and the churn series are the same population
 * seen two ways, and reading them at different moments would let them
 * disagree.
 */
export async function getAdvancedReports(
  session: StaffSession,
): Promise<AdvancedReports> {
  const tenantId = session.tenantId;
  const now = new Date();
  const from = new Date(now.getTime() - NETWORK_WINDOW_DAYS * 86_400_000);

  const [subs, dunning, usageRollups, network] = await Promise.all([
    withTenant(tenantId, (tx) =>
      tx.subscription.findMany({
        where: { tenantId },
        select: {
          id: true,
          status: true,
          isTrial: true,
          createdAt: true,
          endedAt: true,
          accessType: true,
          plan: { select: { name: true, priceMinor: true, dataCapBytes: true } },
        },
      }),
    ),

    withTenant(tenantId, (tx) =>
      tx.dunningAction.findMany({
        where: { tenantId },
        orderBy: { sentAt: "desc" },
        take: 200,
        select: {
          id: true,
          invoiceId: true,
          action: true,
          channel: true,
          outcome: true,
          amountMinor: true,
          sentAt: true,
          customer: { select: { fullName: true } },
          invoice: {
            select: { status: true, amountPaidMinor: true, totalMinor: true },
          },
        },
      }),
    ),

    withTenant(tenantId, (tx) =>
      tx.usageRollup.findMany({
        where: { tenantId },
        select: {
          inputOctets: true,
          outputOctets: true,
          subscription: {
            select: {
              plan: { select: { name: true, dataCapBytes: true } },
            },
          },
        },
      }),
    ),

    networkUtilisation(tenantId, from),
  ]);

  // The snapshot the pure functions take.
  const cohortSubs: CohortSubscription[] = subs.map((s) => ({
    id: s.id,
    status: s.status,
    priceMinor: s.plan.priceMinor,
    startedAt: s.createdAt,
    endedAt: s.endedAt,
    isTrial: s.isTrial,
    planName: s.plan.name,
    cohort: monthKey(s.createdAt),
  }));

  const planEconomicsRows = await planEconomics(tenantId);

  // The plan retention, from the same population as the cohorts.
  const planRetention: PlanRetention[] = [];
  const byPlan = new Map<string, CohortSubscription[]>();
  for (const sub of cohortSubs) {
    const list = byPlan.get(sub.planName) ?? [];
    list.push(sub);
    byPlan.set(sub.planName, list);
  }
  for (const [plan, members] of byPlan) {
    const retained = members.filter(
      (s) => (s.status === "active" || s.status === "grace") && !s.isTrial,
    );
    planRetention.push({
      plan,
      subscribers: members.length,
      retained: retained.length,
      retentionPercent:
        members.length === 0 ? 0 : (retained.length / members.length) * 100,
      arpuMinor:
        retained.length === 0
          ? 0n
          : retained.reduce((sum, s) => sum + s.priceMinor, 0n) /
            BigInt(retained.length),
    });
  }
  planRetention.sort((a, b) => b.subscribers - a.subscribers);

  // The dunning, and whether the money was recovered.
  //
  // "Recovered" means the invoice it was about has been paid — or has
  // been paid enough of that the balance is gone. Without the invoice the
  // campaign looks successful because the platform sent a lot of messages,
  // and sending a lot of messages is not the point.
  const dunningRecords = dunning.map((row) => ({
    invoiceId: row.invoiceId,
    action: row.action,
    sentAt: row.sentAt,
    amountMinor: row.amountMinor,
    recovered: row.invoice
      ? row.invoice.status === "paid" ||
        row.invoice.amountPaidMinor >= row.invoice.totalMinor
      : false,
  }));

  const dunningSummary = dunningEffectiveness(dunningRecords);

  return {
    cohorts: cohortTable(cohortSubs, now),
    churn: churnSeries(cohortSubs, COHORT_MONTHS, now),
    lifetime: lifetimeValue(cohortSubs),
    forecast: forecastMrr(cohortSubs, 3, now),
    planEconomics: planEconomicsRows,
    planRetention,
    network,
    dunning: {
      actions: dunningSummary.actions,
      recoveredMinor: dunningSummary.recoveredMinor,
      writtenOffMinor: dunningSummary.writtenOffMinor,
      recoveryRatePercent: dunningSummary.recoveryRatePercent,
      records: dunning.map((row) => ({
        action: row.action,
        channel: row.channel,
        outcome: row.outcome,
        amountMinor: row.amountMinor,
        sentAt: row.sentAt,
        recovered:
          row.invoice !== null &&
          (row.invoice.status === "paid" ||
            row.invoice.amountPaidMinor >= row.invoice.totalMinor),
        customerName: row.customer?.fullName ?? null,
      })),
    },
    usage: usageDistribution(
      usageRollups.map((row) => ({
        planName: row.subscription.plan.name,
        capBytes: row.subscription.plan.dataCapBytes,
        usedBytes: row.inputOctets + row.outputOctets,
      })),
    ),
    subscriptions: subs.length,
  };
}

/**
 * What the network carried.
 *
 * The sessions are grouped by subscriber first and then joined to the
 * subscription and the site, because the session log has no site on it —
 * it has the subscriber, and the subscriber has the site. Grouping first
 * keeps the join small: one row per subscriber rather than one per
 * session.
 */
async function networkUtilisation(
  tenantId: string,
  from: Date,
): Promise<NetworkUtilisation> {
  return withTenant(tenantId, async (tx) => {
    const grouped = await tx.networkSessionLog.groupBy({
      by: ["subscriberId"],
      where: { tenantId, startedAt: { gte: from } },
      _count: { _all: true },
      _sum: { bytesIn: true, bytesOut: true, seconds: true },
    });

    const subscriberIds = grouped
      .map((row) => row.subscriberId)
      .filter((id): id is string => Boolean(id));

    const subscriptions = await tx.subscription.findMany({
      where: { tenantId, id: { in: subscriberIds } },
      select: {
        id: true,
        accessType: true,
        site: { select: { name: true } },
      },
    });

    const byId = new Map(subscriptions.map((s) => [s.id, s]));

    let bytesIn = 0n;
    let bytesOut = 0n;
    let seconds = 0n;
    let sessions = 0;

    const accessTypes = new Map<string, NetworkAccessType>();
    const sites = new Map<string, NetworkSite>();

    for (const row of grouped) {
      const count = row._count._all;
      const inBytes = row._sum.bytesIn ?? 0n;
      const outBytes = row._sum.bytesOut ?? 0n;
      const secs = row._sum.seconds ?? 0n;

      bytesIn += inBytes;
      bytesOut += outBytes;
      seconds += secs;
      sessions += count;

      const subscriber = row.subscriberId ? byId.get(row.subscriberId) : undefined;
      const accessType = subscriber?.accessType ?? "unknown";
      const site = subscriber?.site?.name ?? "No site";

      const access = accessTypes.get(accessType) ?? {
        accessType,
        subscribers: 0,
        sessions: 0,
        bytes: 0n,
      };
      access.subscribers += 1;
      access.sessions += count;
      access.bytes += inBytes + outBytes;
      accessTypes.set(accessType, access);

      const siteRow = sites.get(site) ?? {
        site,
        subscribers: 0,
        sessions: 0,
        bytes: 0n,
      };
      siteRow.subscribers += 1;
      siteRow.sessions += count;
      siteRow.bytes += inBytes + outBytes;
      sites.set(site, siteRow);
    }

    return {
      windowDays: NETWORK_WINDOW_DAYS,
      from,
      sessions,
      subscribersSeen: grouped.length,
      bytesIn,
      bytesOut,
      totalBytes: bytesIn + bytesOut,
      averageSessionSeconds:
        sessions === 0 ? 0 : Number(seconds / BigInt(sessions)),
      byAccessType: [...accessTypes.values()].sort((a, b) =>
        b.bytes === a.bytes ? 0 : b.bytes > a.bytes ? -1 : 1,
      ),
      bySite: [...sites.values()].sort((a, b) =>
        b.bytes === a.bytes ? 0 : b.bytes > a.bytes ? -1 : 1,
      ),
    };
  });
}
