/**
 * Platform analytics.
 *
 * THE QUESTION THIS ANSWERS
 *
 * Every other screen in the console answers a question about the
 * operator's BUSINESS: how much money came in, who owes what, which plan
 * is carrying the estate.
 *
 * This one answers a question about the PLATFORM: is it actually doing
 * its job, and is anybody actually using it?
 *
 *   "I put a team in a new town last month. How is it going?"
 *     — activity per site, subscriptions added, collections made.
 *
 *   "Is the system quietly failing for me?"
 *     — the sign-in success rate, the provisioning success rate, the
 *       payment success rate. A platform that fails quietly is worse
 *       than one that is down, because it looks up.
 *
 *   "What do my people actually do in it?"
 *     — the actions, counted.
 *
 * WHY IT IS ALL AGGREGATES
 *
 * Every number here is a SQL aggregate over tables the platform already
 * writes: the audit log for what people did, the login attempts for who
 * got in, the radius provisions for whether a subscriber could connect,
 * the payment intents for whether the money arrived, and the vouchers for
 * what was sold at the counter.
 *
 * None of it is a new table, so none of it can drift away from the truth
 * the platform already keeps. The audit log in particular is the record
 * of what happened; this module only counts it.
 *
 * THE WINDOW
 *
 * Thirty days by default, because that is the period an operator thinks
 * in when they ask "is this working". Seven and ninety are offered too,
 * because the same question has a different right answer depending on
 * whether you are watching a week or a quarter.
 */

import { withTenant } from "../db";

export const ACTIVITY_WINDOWS = [
  { key: "7", days: 7, label: "7 days" },
  { key: "30", days: 30, label: "30 days" },
  { key: "90", days: 90, label: "90 days" },
] as const;

export type ActivityWindow = (typeof ACTIVITY_WINDOWS)[number]["key"];

export function windowDays(key: string | undefined): number {
  const found = ACTIVITY_WINDOWS.find((w) => w.key === key);
  return found ? found.days : 30;
}

/**
 * One day on the chart.
 */
export interface ActivityDay {
  /** The day, as YYYY-MM-DD. */
  date: string;
  /** The label under the axis. */
  label: string;
  /** Everything that happened that day. */
  events: number;
  /** How many of them were a person doing something. */
  byPeople: number;
  /** How many of them were the platform doing something. */
  bySystem: number;
}

/**
 * One action, counted.
 */
export interface ActionCount {
  action: string;
  /** What the operator calls it. */
  label: string;
  count: number;
}

/**
 * The reliability panel.
 *
 * Each rate is a fraction of attempts that succeeded, with the number of
 * attempts behind it, so a rate of 100% on three attempts does not look
 * the same as 100% on three hundred.
 */
export interface Reliability {
  /** Sign-ins that worked, out of all sign-in attempts. */
  signIns: { ok: number; total: number; rate: number | null };
  /** Subscribers the platform managed to put on the router. */
  provisioning: { ok: number; total: number; rate: number | null };
  /** M-Pesa payments that landed. */
  payments: { ok: number; total: number; rate: number | null };
  /** Hotspot codes that were sold and redeemed. */
  vouchers: { ok: number; total: number; rate: number | null };
}

/**
 * What the platform is being used for.
 */
export interface Adoption {
  /** Subscribers added in the window. */
  subscribersAdded: number;
  /** Hotspot customers created through the portal. */
  hotspotCustomers: number;
  /** Vouchers made. */
  vouchersMade: number;
  /** Vouchers redeemed. */
  vouchersRedeemed: number;
  /** Money collected in the window. */
  collectedMinor: bigint;
  /** Sites with a subscription on them. */
  activeSites: number;
  /** The sites, and how many subscribers each has. */
  bySite: Array<{
    id: string;
    name: string;
    subscribers: number;
    collectedMinor: bigint;
  }>;
}

/**
 * Everything the page needs, in one read.
 */
export interface PlatformAnalytics {
  window: { days: number; label: string };
  series: ActivityDay[];
  actions: ActionCount[];
  reliability: Reliability;
  adoption: Adoption;
  /** The most recent things that happened, newest first. */
  feed: Array<{
    id: string;
    action: string;
    label: string;
    actor: string | null;
    entity: string | null;
    createdAt: Date;
  }>;
}

const ACTION_LABELS: Record<string, string> = {
  "auth.login": "Signed in",
  "auth.login_failed": "Sign-in failed",
  "auth.logout": "Signed out",
  "subscriber.created": "Subscriber added",
  "subscriber.updated": "Subscriber changed",
  "subscriber.suspended": "Subscriber suspended",
  "subscriber.reactivated": "Subscriber reconnected",
  "subscriber.churned": "Subscriber churned",
  "subscription.trial_started": "Trial started",
  "subscription.renewed": "Subscription renewed",
  "invoice.generated": "Invoice raised",
  "invoice.paid": "Invoice paid",
  "invoice.voided": "Invoice voided",
  "payment.initiated": "Payment started",
  "payment.settled": "Payment received",
  "payment.failed": "Payment failed",
  "voucher.batch_generated": "Vouchers made",
  "voucher.redeemed": "Voucher redeemed",
  "router.wired": "Router wired",
  "router.wire_failed": "Router wiring failed",
  "router.verified": "Router checked",
  "router.registered": "Router registered",
  "router.provisioned": "Subscriber provisioned",
  "portal.granted": "Portal access granted",
  "settings.updated": "Settings changed",
  "site.created": "Site added",
  "site.updated": "Site changed",
  "plan.created": "Package added",
  "plan.price_changed": "Package price changed",
  "staff.invited": "Staff invited",
  "staff.role_changed": "Role changed",
};

export function actionLabel(action: string): string {
  return (
    ACTION_LABELS[action] ??
    action
      .replace(/[._]/g, " ")
      .replace(/^\w/, (c) => c.toUpperCase())
  );
}

function rate(ok: number, total: number): number | null {
  if (total === 0) return null;
  return Math.round((ok / total) * 1000) / 10;
}

/**
 * Count the platform's own activity.
 */
export async function organisationAnalytics(
  tenantId: string,
  windowKey?: string,
): Promise<PlatformAnalytics> {
  const days = windowDays(windowKey);

  const [series, actions, reliability, adoption, feed] = await Promise.all([
    activitySeries(tenantId, days),
    actionBreakdown(tenantId, days),
    reliabilityPanel(tenantId, days),
    adoptionPanel(tenantId, days),
    activityFeed(tenantId),
  ]);

  const window = ACTIVITY_WINDOWS.find((w) => w.days === days);

  return {
    window: { days, label: window?.label ?? `${days} days` },
    series,
    actions,
    reliability,
    adoption,
    feed,
  };
}

/**
 * A day-by-day count of everything that happened.
 */
export async function activitySeries(
  tenantId: string,
  days: number,
): Promise<ActivityDay[]> {
  const since = new Date(Date.now() - days * 86400000);

  const rows = await withTenant(tenantId, (tx) =>
    tx.auditLog.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true, actorIdentityId: true, actorStaffId: true, actorRole: true },
    }),
  );

  const buckets = new Map<string, { events: number; people: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(Date.now() - i * 86400000);
    buckets.set(date.toISOString().slice(0, 10), { events: 0, people: 0 });
  }

  for (const row of rows) {
    const key = row.createdAt.toISOString().slice(0, 10);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.events += 1;
    if (row.actorIdentityId || row.actorStaffId || row.actorRole) bucket.people += 1;
  }

  return [...buckets.entries()].map(([date, bucket]) => ({
    date,
    label: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }),
    events: bucket.events,
    byPeople: bucket.people,
    bySystem: bucket.events - bucket.people,
  }));
}

/**
 * What was done, most frequent first.
 */
export async function actionBreakdown(
  tenantId: string,
  days: number,
): Promise<ActionCount[]> {
  const since = new Date(Date.now() - days * 86400000);

  const rows = await withTenant(tenantId, (tx) =>
    tx.auditLog.groupBy({
      by: ["action"],
      where: { createdAt: { gte: since } },
      _count: { action: true },
    }),
  );

  return rows
    .map((row) => ({
      action: row.action,
      label: actionLabel(row.action),
      count: row._count.action,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
}

/**
 * Did it work?
 */
export async function reliabilityPanel(
  tenantId: string,
  days: number,
): Promise<Reliability> {
  const since = new Date(Date.now() - days * 86400000);

  const [signIns, provisions, payments, vouchers] = await withTenant(
    tenantId,
    async (tx) => {
      const signInRows = await tx.loginAttempt.findMany({
        where: { createdAt: { gte: since } },
        select: { ok: true },
      });
      const provisionRows = await tx.radiusProvision.findMany({
        where: { createdAt: { gte: since } },
        select: { state: true },
      });
      const paymentRows = await tx.paymentIntent.findMany({
        where: { createdAt: { gte: since } },
        select: { status: true },
      });
      const voucherRows = await tx.voucher.findMany({
        where: { createdAt: { gte: since } },
        select: { status: true },
      });
      return [signInRows, provisionRows, paymentRows, voucherRows] as const;
    },
  );

  const signInOk = signIns.filter((r) => r.ok).length;
  const provisionOk = provisions.filter(
    (r) => r.state === "applied" || r.state === "drifted",
  ).length;
  const paymentOk = payments.filter((r) => r.status === "success").length;
  const voucherOk = vouchers.filter((r) => r.status === "active").length;

  return {
    signIns: {
      ok: signInOk,
      total: signIns.length,
      rate: rate(signInOk, signIns.length),
    },
    provisioning: {
      ok: provisionOk,
      total: provisions.length,
      rate: rate(provisionOk, provisions.length),
    },
    payments: {
      ok: paymentOk,
      total: payments.length,
      rate: rate(paymentOk, payments.length),
    },
    vouchers: {
      ok: voucherOk,
      total: vouchers.length,
      rate: rate(voucherOk, vouchers.length),
    },
  };
}

/**
 * What the platform is being used for.
 */
export async function adoptionPanel(
  tenantId: string,
  days: number,
): Promise<Adoption> {
  const since = new Date(Date.now() - days * 86400000);

  return withTenant(tenantId, async (tx) => {
    const subscriptions = await tx.subscription.findMany({
      where: { createdAt: { gte: since } },
      select: {
        id: true,
        siteId: true,
        accessType: true,
        site: { select: { id: true, name: true } },
      },
    });

    const vouchers = await tx.voucher.findMany({
      where: { createdAt: { gte: since } },
      select: { status: true },
    });

    const payments = await tx.paymentIntent.findMany({
      where: { createdAt: { gte: since }, status: "success" },
      select: { amountMinor: true, customerId: true },
    });

    const collectedMinor = payments.reduce(
      (sum, p) => sum + p.amountMinor,
      0n,
    );

    const siteMap = new Map<
      string,
      { id: string; name: string; subscribers: number; collectedMinor: bigint }
    >();

    for (const subscription of subscriptions) {
      if (!subscription.site) continue;
      const entry = siteMap.get(subscription.site.id) ?? {
        id: subscription.site.id,
        name: subscription.site.name,
        subscribers: 0,
        collectedMinor: 0n,
      };
      entry.subscribers += 1;
      siteMap.set(subscription.site.id, entry);
    }

    return {
      subscribersAdded: subscriptions.length,
      hotspotCustomers: subscriptions.filter(
        (s) => s.accessType === "hotspot",
      ).length,
      vouchersMade: vouchers.length,
      vouchersRedeemed: vouchers.filter((v) => v.status === "active").length,
      collectedMinor,
      activeSites: siteMap.size,
      bySite: [...siteMap.values()].sort(
        (a, b) => b.subscribers - a.subscribers,
      ),
    };
  });
}

/**
 * The most recent things that happened.
 */
export async function activityFeed(tenantId: string): Promise<
  PlatformAnalytics["feed"]
> {
  const rows = await withTenant(tenantId, (tx) =>
    tx.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        action: true,
        entity: true,
        actorIdentity: { select: { fullName: true } },
        actorStaffId: true,
        actorRole: true,
        createdAt: true,
      },
    }),
  );

  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    label: actionLabel(row.action),
    actor: row.actorIdentity?.fullName ?? (row.action === "account.deleted" ? "Former account" : row.actorStaffId || row.actorRole ? "Former staff member" : "The system"),
    entity: row.entity,
    createdAt: row.createdAt,
  }));
}
