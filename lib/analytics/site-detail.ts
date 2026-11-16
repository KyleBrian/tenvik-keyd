/**
 * The analytics for one place.
 *
 * WHY THIS EXISTS BESIDE lib/analytics/sites.ts
 *
 * The site summary already answers "how many subscribers, how much
 * revenue, how much traffic" for every site. Those numbers are the ones
 * the sites screen shows and the ones the operator already trusts, so
 * this module does not recompute them — it READS them, from the same
 * place, so the router screen and the sites screen cannot disagree.
 *
 * What the site summary does not carry is the two things an operator
 * asks when they open a router: what the customers there are on (the
 * plan mix), and how much of that money is late (the arrears).
 *
 * Those two are computed here, over the same subscription column the
 * site summary rolls up, so they answer about the same population.
 *
 * A NOTE ON WHAT "ARREARS AT A SITE" MEANS
 *
 * An invoice belongs to a customer, and a customer may have more than
 * one subscription. Attributing an invoice to a place therefore means
 * attributing it to the subscriptions at that place, and an invoice with
 * no subscription — a one-off, a hardware sale — is not attributable at
 * all. It is excluded rather than spread across the places, because
 * spreading it would be a guess dressed as a number.
 */

import { withTenant } from "@/lib/db";
import { calculateArrears, type ArrearsBucket } from "../analytics";
import { siteSummaries, type SiteSummary } from "./sites";

/** The plan mix at a place. */
export interface SitePlanMix {
  plan: string;
  /** How many subscribers are on this plan. */
  subscribers: number;
  /** The recurring revenue from this plan, in minor units. */
  mrrMinor: bigint;
}

/** Everything the "this place" panel shows. */
export interface SitePlaceAnalytics {
  /** The site, or null when the id does not belong to this operator. */
  site: SiteSummary | null;
  /** The plan mix, biggest first. */
  planMix: SitePlanMix[];
  /** The arrears ageing for this place. */
  arrears: {
    buckets: ArrearsBucket[];
    totalMinor: bigint;
    /** How many invoices are overdue. */
    invoices: number;
  };
  /** The recurring revenue, in minor units. */
  revenueMinor: bigint;
  /** The subscribers at the place. */
  subscribers: number;
  /** The traffic through the place, in bytes. */
  usageBytes: bigint;
}

/**
 * The analytics for one place.
 */
export async function sitePlaceAnalytics(
  tenantId: string,
  siteId: string | null,
): Promise<SitePlaceAnalytics> {
  if (!siteId) {
    return {
      site: null,
      planMix: [],
      arrears: { buckets: [], totalMinor: 0n, invoices: 0 },
      revenueMinor: 0n,
      subscribers: 0,
      usageBytes: 0n,
    };
  }

  const summaries = await siteSummaries(tenantId);
  const site = summaries.find((entry) => entry.id === siteId) ?? null;
  if (!site) {
    return {
      site: null,
      planMix: [],
      arrears: { buckets: [], totalMinor: 0n, invoices: 0 },
      revenueMinor: 0n,
      subscribers: 0,
      usageBytes: 0n,
    };
  }

  const subscriptions = await withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: { tenantId, siteId },
      select: {
        id: true,
        status: true,
        isTrial: true,
        plan: { select: { name: true, priceMinor: true } },
      },
    }),
  );

  // The plan mix. A suspended subscriber is not counted as a subscriber
  // on the plan — they are still ON the plan, they are just not being
  // served — so the count here is every subscription on the plan, and
  // the revenue is the earning ones.
  const mix = new Map<string, SitePlanMix>();
  for (const subscription of subscriptions) {
    const entry = mix.get(subscription.plan.name) ?? {
      plan: subscription.plan.name,
      subscribers: 0,
      mrrMinor: 0n,
    };
    entry.subscribers += 1;

    const earning =
      (subscription.status === "active" || subscription.status === "grace") &&
      !subscription.isTrial;
    if (earning) entry.mrrMinor += subscription.plan.priceMinor;

    mix.set(subscription.plan.name, entry);
  }

  const planMix = [...mix.values()].sort((a, b) => {
    // BigInt comparison, not subtraction into a Number: the difference
    // between two revenue figures can exceed what a double holds
    // exactly, and a sort key that is off by a fraction puts the
    // biggest plan second.
    if (a.mrrMinor === b.mrrMinor) return a.plan.localeCompare(b.plan);
    return a.mrrMinor > b.mrrMinor ? -1 : 1;
  });

  // The arrears. The invoices are joined to the subscriptions at this
  // place through the subscription column.
  const siteSubscriptionIds = new Set(subscriptions.map((s) => s.id));

  const invoices = await withTenant(tenantId, (tx) =>
    tx.invoice.findMany({
      where: { tenantId, subscriptionId: { not: null } },
      select: {
        subscriptionId: true,
        totalMinor: true,
        dueAt: true,
        status: true,
      },
    }),
  );

  const atThisSite = invoices.filter(
    (invoice) =>
      invoice.subscriptionId !== null &&
      siteSubscriptionIds.has(invoice.subscriptionId),
  );

  const arrears = calculateArrears(
    atThisSite.map((invoice) => ({
      amountMinor: invoice.totalMinor,
      dueAt: invoice.dueAt,
      paid: invoice.status === "paid",
    })),
  );

  const unpaid = atThisSite.filter((invoice) => invoice.status !== "paid");

  return {
    site,
    planMix,
    arrears: {
      buckets: arrears.buckets,
      totalMinor: arrears.totalMinor,
      invoices: unpaid.length,
    },
    revenueMinor: site.revenue.totalMinor,
    subscribers: site.subscribers.total,
    usageBytes: site.usageBytes,
  };
}
