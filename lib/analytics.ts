/**
 * Analytics engine.
 *
 * Pure functions over plain data so the maths is unit-testable without a
 * database. The dashboard passes in rows it has already fetched; this module
 * never touches Prisma.
 *
 * Money is bigint minor units throughout. Percentages are returned as numbers
 * in 0-100 for display.
 */

export interface SubscriptionSnapshot {
  id: string;
  status: string;
  priceMinor: bigint;
  startedAt: Date;
  endedAt: Date | null;
  isTrial: boolean;
  planName: string;
}

/**
 * What the analytics need to know about a subscription, taken from a row.
 *
 * The one thing worth reading twice is `startedAt`.
 *
 * IT IS THE JOIN DATE, NOT THE START OF THE CURRENT BILLING PERIOD.
 *
 * `currentPeriodStart` is where the subscriber is *now* in their billing
 * cycle. For a monthly subscription that is always inside the last thirty
 * days, so counting it as "joined" made every subscriber in the book look
 * brand new and left the six-month growth chart showing one spike and five
 * empty months — for every operator, not just the demo one.
 *
 * `cycleAnchor` is the day the subscription was anchored to. It is
 * preserved when a plan changes mid-period, so it stays the join date.
 */
export function toSubscriptionSnapshot(row: {
  id: string;
  status: string;
  priceMinor: bigint;
  cycleAnchor: Date;
  endedAt: Date | null;
  isTrial: boolean;
  planName: string;
}): SubscriptionSnapshot {
  return {
    id: row.id,
    status: row.status,
    priceMinor: row.priceMinor,
    startedAt: row.cycleAnchor,
    endedAt: row.endedAt,
    isTrial: row.isTrial,
    planName: row.planName,
  };
}

export interface PaymentSnapshot {
  amountMinor: bigint;
  paidAt: Date;
  reversed: boolean;
}

export interface InvoiceSnapshot {
  amountMinor: bigint;
  dueAt: Date;
  paid: boolean;
}

export interface ArrearsBucket {
  label: string;
  amountMinor: bigint;
  count: number;
}

export interface OverviewAnalytics {
  activeSubscribers: number;
  trialSubscribers: number;
  suspendedSubscribers: number;
  mrrMinor: bigint;
  arpuMinor: bigint;
  churnedLast30: number;
  newLast30: number;
  netGrowthLast30: number;
  churnRatePercent: number;
  collectionRatePercent: number;
  outstandingMinor: bigint;
  arrears: ArrearsBucket[];
  revenueByPlan: Array<{ plan: string; mrrMinor: bigint; count: number }>;
  growthSeries: Array<{ month: string; added: number; churned: number; net: number }>;
}

const DAY = 24 * 60 * 60 * 1000;

/** Is a subscription currently earning revenue? */
export function isRevenueBearing(s: SubscriptionSnapshot): boolean {
  return s.status === "active" || s.status === "grace";
}

/**
 * Monthly recurring revenue.
 *
 * Trials are excluded — a free trial is not recurring revenue, and including
 * it inflates MRR and makes every growth metric look better than it is.
 */
export function calculateMrr(subs: SubscriptionSnapshot[]): bigint {
  return subs
    .filter((s) => isRevenueBearing(s) && !s.isTrial)
    .reduce((sum, s) => sum + s.priceMinor, 0n);
}

/** Average revenue per active, non-trial subscriber. */
export function calculateArpu(
  subs: SubscriptionSnapshot[],
): bigint {
  const paying = subs.filter((s) => isRevenueBearing(s) && !s.isTrial);
  if (paying.length === 0) return 0n;
  return calculateMrr(subs) / BigInt(paying.length);
}

function inLast30Days(d: Date, now: Date): boolean {
  return d.getTime() > now.getTime() - 30 * DAY && d.getTime() <= now.getTime();
}

export function calculateGrowth(
  subs: SubscriptionSnapshot[],
  now: Date = new Date(),
): { newLast30: number; churnedLast30: number; net: number; churnRate: number } {
  const newLast30 = subs.filter((s) => inLast30Days(s.startedAt, now)).length;

  const churnedLast30 = subs.filter(
    (s) =>
      s.endedAt !== null &&
      inLast30Days(s.endedAt, now) &&
      (s.status === "cancelled" || s.status === "terminated"),
  ).length;

  // Churn rate is measured against the base that could have churned.
  const eligible = subs.filter(
    (s) => s.startedAt.getTime() < now.getTime() - 30 * DAY,
  ).length;

  return {
    newLast30,
    churnedLast30,
    net: newLast30 - churnedLast30,
    churnRate: eligible === 0 ? 0 : (churnedLast30 / eligible) * 100,
  };
}

/**
 * Arrears ageing.
 *
 * Buckets follow standard credit-control practice. Money that is more than
 * 90 days overdue is effectively bad debt and should be provisioned for, so
 * it is separated from the current bucket.
 */
export function calculateArrears(
  invoices: InvoiceSnapshot[],
  now: Date = new Date(),
): { buckets: ArrearsBucket[]; totalMinor: bigint } {
  const definitions = [
    { label: "1-30 days", min: 1, max: 30 },
    { label: "31-60 days", min: 31, max: 60 },
    { label: "61-90 days", min: 61, max: 90 },
    { label: "90+ days", min: 91, max: Infinity },
  ];

  const buckets: ArrearsBucket[] = definitions.map((d) => ({
    label: d.label,
    amountMinor: 0n,
    count: 0,
  }));

  let totalMinor = 0n;

  for (const inv of invoices) {
    if (inv.paid) continue;

    const daysOverdue = Math.floor(
      (now.getTime() - inv.dueAt.getTime()) / DAY,
    );
    if (daysOverdue <= 0) continue; // not yet due

    const bucket = definitions.find(
      (d) => daysOverdue >= d.min && daysOverdue <= d.max,
    );
    if (!bucket) continue;

    const idx = definitions.indexOf(bucket);
    buckets[idx]!.amountMinor += inv.amountMinor;
    buckets[idx]!.count += 1;
    totalMinor += inv.amountMinor;
  }

  return { buckets, totalMinor };
}

/**
 * Collection rate: what share of what was billed was actually collected.
 *
 * Reversed payments are excluded from collected revenue — the money came
 * back, so counting it as collected is exactly the error that makes a
 * reconciliation look green while the bank account is short.
 */
export function calculateCollectionRate(
  invoices: InvoiceSnapshot[],
  payments: PaymentSnapshot[],
): number {
  const billed = invoices.reduce((s, i) => s + i.amountMinor, 0n);
  if (billed === 0n) return 0;

  const collected = payments
    .filter((p) => !p.reversed)
    .reduce((s, p) => s + p.amountMinor, 0n);

  return Number((Number(collected) / Number(billed)) * 100);
}

/** MRR grouped by plan, highest first. */
export function revenueByPlan(
  subs: SubscriptionSnapshot[],
): Array<{ plan: string; mrrMinor: bigint; count: number }> {
  const map = new Map<string, { mrrMinor: bigint; count: number }>();

  for (const s of subs) {
    if (!isRevenueBearing(s) || s.isTrial) continue;
    const entry = map.get(s.planName) ?? { mrrMinor: 0n, count: 0 };
    entry.mrrMinor += s.priceMinor;
    entry.count += 1;
    map.set(s.planName, entry);
  }

  return [...map.entries()]
    .map(([plan, v]) => ({ plan, ...v }))
    .sort((a, b) => (b.mrrMinor > a.mrrMinor ? 1 : b.mrrMinor < a.mrrMinor ? -1 : 0));
}

/**
 * Net subscriber growth per month.
 *
 * Churn is attributed to the month the subscription ended, not the month it
 * started, so a subscriber that joined in January and left in March nets to
 * zero across the two months rather than looking like two separate events.
 */
export function growthSeries(
  subs: SubscriptionSnapshot[],
  months = 6,
  now: Date = new Date(),
): Array<{ month: string; added: number; churned: number; net: number }> {
  const result: Array<{ month: string; added: number; churned: number; net: number }> = [];

  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1),
    );
    const monthKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const monthEnd = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1),
    );

    const added = subs.filter(
      (s) => s.startedAt >= d && s.startedAt < monthEnd,
    ).length;

    const churned = subs.filter(
      (s) =>
        s.endedAt !== null &&
        s.endedAt >= d &&
        s.endedAt < monthEnd &&
        (s.status === "cancelled" || s.status === "terminated"),
    ).length;

    result.push({ month: monthKey, added, churned, net: added - churned });
  }

  return result;
}

/** Assemble the full overview. */
export function buildOverview(input: {
  subscriptions: SubscriptionSnapshot[];
  payments: PaymentSnapshot[];
  invoices: InvoiceSnapshot[];
  now?: Date;
}): OverviewAnalytics {
  const now = input.now ?? new Date();
  const { buckets, totalMinor } = calculateArrears(input.invoices, now);
  const growth = calculateGrowth(input.subscriptions, now);

  const active = input.subscriptions.filter(
    (s) => s.status === "active" && !s.isTrial,
  ).length;

  const trial = input.subscriptions.filter((s) => s.isTrial).length;
  const suspended = input.subscriptions.filter(
    (s) => s.status === "suspended" || s.status === "expired",
  ).length;

  return {
    activeSubscribers: active,
    trialSubscribers: trial,
    suspendedSubscribers: suspended,
    mrrMinor: calculateMrr(input.subscriptions),
    arpuMinor: calculateArpu(input.subscriptions),
    churnedLast30: growth.churnedLast30,
    newLast30: growth.newLast30,
    netGrowthLast30: growth.net,
    churnRatePercent: growth.churnRate,
    collectionRatePercent: calculateCollectionRate(
      input.invoices,
      input.payments,
    ),
    outstandingMinor: totalMinor,
    arrears: buckets,
    revenueByPlan: revenueByPlan(input.subscriptions),
    growthSeries: growthSeries(input.subscriptions, 6, now),
  };
}

/** Format minor units for display. */
export function formatMoney(minor: bigint, currency = "KES"): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / 100n;
  const cents = abs % 100n;
  const symbol = currency === "KES" ? "KES " : `${currency} `;
  return `${negative ? "-" : ""}${symbol}${whole.toLocaleString("en-KE")}.${String(cents).padStart(2, "0")}`;
}

/** Compact money for tight spaces: KES 1.2M, KES 45K. */
export function formatMoneyCompact(minor: bigint): string {
  const whole = Number(minor / 100n);
  if (whole >= 1_000_000) return `KES ${(whole / 1_000_000).toFixed(1)}M`;
  if (whole >= 1_000) return `KES ${Math.round(whole / 1_000)}K`;
  return `KES ${whole}`;
}

/**
 * A month, named.
 *
 * "2026-06" is a key, not a label. A chart whose axis says "06, 07, 08"
 * asks the reader to do the conversion themselves, which is the one thing a
 * chart should never ask.
 *
 * The year is left off the label because the axis is a run of consecutive
 * months and the reader can see where the year turns; the full key is on
 * the tooltip.
 */
export function monthLabel(month: string): string {
  const parts = month.split("-");
  const index = Number(parts[1]) - 1;
  const names = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return names[index] ?? month;
}
