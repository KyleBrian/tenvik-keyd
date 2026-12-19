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
  /**
   * How the subscriber gets on the network: pppoe or hotspot.
   *
   * Null on a row written before the platform knew the difference, and the
   * mix treats a null as "not classified" rather than guessing.
   */
  accessType?: string | null;
  /**
   * How the subscriber is physically connected: fiber, wireless or
   * fixed_wireless. Null means nobody has classified the line.
   */
  connectionType?: string | null;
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
  accessType?: string | null;
  connectionType?: string | null;
}): SubscriptionSnapshot {
  return {
    id: row.id,
    status: row.status,
    priceMinor: row.priceMinor,
    startedAt: row.cycleAnchor,
    endedAt: row.endedAt,
    isTrial: row.isTrial,
    planName: row.planName,
    accessType: row.accessType ?? null,
    connectionType: row.connectionType ?? null,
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
  /**
   * How much of the invoice has already been paid.
   *
   * Optional, because the callers that only care about "was it paid" do
   * not need it. But a part-paid invoice is neither paid nor unpaid, and
   * treating it as wholly owed makes the arrears page ask a customer who
   * has already paid to pay again.
   */
  amountPaidMinor?: bigint;
  /**
   * When the invoice was raised.
   *
   * Optional, because the older callers do not need it — but "what was
   * billed this month" is a question the dashboard has to be able to ask,
   * and an invoice has no month without the day it was raised.
   */
  issuedAt?: Date;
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

    // What is still owed, not what the bill said when it was issued.
    const owed = inv.amountMinor - (inv.amountPaidMinor ?? 0n);
    if (owed <= 0n) continue; // settled, or overpaid and held as credit

    const daysOverdue = Math.floor(
      (now.getTime() - inv.dueAt.getTime()) / DAY,
    );
    if (daysOverdue <= 0) continue; // not yet due

    const bucket = definitions.find(
      (d) => daysOverdue >= d.min && daysOverdue <= d.max,
    );
    if (!bucket) continue;

    const idx = definitions.indexOf(bucket);
    buckets[idx]!.amountMinor += owed;
    buckets[idx]!.count += 1;
    totalMinor += owed;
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

// ---------------------------------------------------------------------------
// The cash position
//
// THE NUMBER THE OWNER CARES ABOUT MOST.
//
// "How much has landed" and "how much is still owed" are one question, and
// answering them on two different panels is how an operator ends up looking
// at a healthy collection rate while the money is not in the bank.
//
// So they are answered together, from the same two sets of rows, and the
// answer is the difference between them.
// ---------------------------------------------------------------------------

export interface CashPosition {
  /** What was billed. */
  billedMinor: bigint;
  /** What has actually landed — reversed payments are not money. */
  collectedMinor: bigint;
  /** Billed, and not yet collected. */
  outstandingMinor: bigint;
  /** Collected as a percentage of billed. */
  collectionRatePercent: number;
  invoiceCount: number;
  paidInvoiceCount: number;
  unpaidInvoiceCount: number;
  /** How late the oldest unpaid invoice is. Zero when nothing is unpaid. */
  oldestUnpaidDays: number;
}

/**
 * The cash position: billed against collected.
 */
export function cashPosition(
  invoices: InvoiceSnapshot[],
  payments: PaymentSnapshot[],
  now: Date = new Date(),
): CashPosition {
  const billedMinor = invoices.reduce((s, i) => s + i.amountMinor, 0n);
  const collectedMinor = payments
    .filter((p) => !p.reversed)
    .reduce((s, p) => s + p.amountMinor, 0n);

  // The gap is billed minus collected, clamped at zero.
  //
  // A negative gap is money collected in advance — a credit on the account,
  // not a debt — and printing it as "owing" would be backwards.
  const gap = billedMinor - collectedMinor;
  const outstandingMinor = gap > 0n ? gap : 0n;

  const unpaid = invoices.filter((i) => !i.paid);
  const oldestUnpaidDays = unpaid.reduce(
    (max, i) =>
      Math.max(
        max,
        Math.floor((now.getTime() - i.dueAt.getTime()) / DAY),
      ),
    0,
  );

  // The rate is worked out in bigint and scaled afterwards. Dividing two
  // bigints as JavaScript numbers first throws away the last cents on a
  // large book, and a collection rate that is a hundredth out is a rate
  // somebody argues about.
  const collectionRatePercent =
    billedMinor === 0n
      ? 0
      : Number((collectedMinor * 10000n) / billedMinor) / 100;

  return {
    billedMinor,
    collectedMinor,
    outstandingMinor,
    collectionRatePercent,
    invoiceCount: invoices.length,
    paidInvoiceCount: invoices.length - unpaid.length,
    unpaidInvoiceCount: unpaid.length,
    oldestUnpaidDays,
  };
}

// ---------------------------------------------------------------------------
// The recurring revenue, month by month
// ---------------------------------------------------------------------------

export interface RevenuePoint {
  /** "2026-06" — a key, not a label. */
  month: string;
  /** What the book was worth at the end of that month. */
  mrrMinor: bigint;
  /** That revenue divided by the paying subscribers behind it. */
  arpuMinor: bigint;
  /** The paying subscribers behind it. */
  payingSubscribers: number;
}

/**
 * The recurring revenue, month by month.
 *
 * WHAT THIS IS, EXACTLY
 *
 * It is the book at the end of each month: every subscription that had
 * joined by then and had not yet left. That is the only definition under
 * which the last point of the line equals the MRR on the dashboard today,
 * which is what makes the line worth reading — the reader can check the
 * right-hand end against the figure they already know.
 *
 * It is NOT recognised revenue in the accounting sense. The platform bills
 * a month at a time, and this series says what the book was worth, not what
 * was invoiced. The two are the same for a healthy book on a monthly plan
 * and different everywhere else.
 *
 * A subscription counts in a month when it had joined by the end of that
 * month and had not ended by the end of that month. Trials are excluded,
 * for the same reason they are excluded from MRR: a free trial is not
 * recurring revenue.
 */
export function revenueSeries(
  subs: SubscriptionSnapshot[],
  months = 6,
  now: Date = new Date(),
): RevenuePoint[] {
  const result: RevenuePoint[] = [];

  for (let i = months - 1; i >= 0; i--) {
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1),
    );
    const monthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1),
    );
    const month = `${monthStart.getUTCFullYear()}-${String(
      monthStart.getUTCMonth() + 1,
    ).padStart(2, "0")}`;

    const live = subs.filter(
      (s) =>
        !s.isTrial &&
        s.startedAt < monthEnd &&
        (s.endedAt === null || s.endedAt >= monthEnd),
    );

    const mrrMinor = live.reduce((sum, s) => sum + s.priceMinor, 0n);
    const count = live.length;

    result.push({
      month,
      mrrMinor,
      // Rounded to the nearest shilling, because an ARPU of KES 2,000.0043
      // is a number nobody has ever wanted to read.
      arpuMinor:
        count === 0
          ? 0n
          : (mrrMinor + BigInt(Math.floor(count / 2))) / BigInt(count),
      payingSubscribers: count,
    });
  }

  return result;
}

// ---------------------------------------------------------------------------
// Who is in the book
// ---------------------------------------------------------------------------

export interface StateMix {
  /** Paying, and on the network. */
  active: number;
  trial: number;
  suspended: number;
  expired: number;
  cancelled: number;
  /** Anything the platform has a state for and this list does not. */
  other: number;
  total: number;
}

/**
 * The state of the book.
 *
 * The five states an operator actually acts on: paying, on trial, suspended
 * for something, run out, and gone. A trial is counted as a trial even
 * though its status says active, because a subscriber on a free trial is
 * not a paying subscriber and counting it as one is the oldest lie in this
 * product.
 */
export function stateMix(subs: SubscriptionSnapshot[]): StateMix {
  const mix: StateMix = {
    active: 0,
    trial: 0,
    suspended: 0,
    expired: 0,
    cancelled: 0,
    other: 0,
    total: subs.length,
  };

  for (const s of subs) {
    if (s.isTrial) {
      mix.trial += 1;
    } else if (s.status === "suspended") {
      mix.suspended += 1;
    } else if (s.status === "expired") {
      mix.expired += 1;
    } else if (s.status === "cancelled" || s.status === "terminated") {
      mix.cancelled += 1;
    } else if (s.status === "active" || s.status === "grace") {
      mix.active += 1;
    } else {
      mix.other += 1;
    }
  }

  return mix;
}

export interface PlanMixRow {
  plan: string;
  /** The paying subscribers on it. */
  subscribers: number;
  mrrMinor: bigint;
}

/**
 * The plan mix: who is on what.
 *
 * Counted over the PAYING subscriptions only. A subscriber who left is not
 * on a plan, and counting them would make every plan look bigger than the
 * revenue behind it.
 */
export function planMix(subs: SubscriptionSnapshot[]): PlanMixRow[] {
  const map = new Map<string, PlanMixRow>();

  for (const s of subs) {
    if (!isRevenueBearing(s) || s.isTrial) continue;
    const row = map.get(s.planName) ?? {
      plan: s.planName,
      subscribers: 0,
      mrrMinor: 0n,
    };
    row.subscribers += 1;
    row.mrrMinor += s.priceMinor;
    map.set(s.planName, row);
  }

  return [...map.values()].sort((a, b) =>
    b.subscribers !== a.subscribers
      ? b.subscribers - a.subscribers
      : b.mrrMinor > a.mrrMinor
        ? 1
        : b.mrrMinor < a.mrrMinor
          ? -1
          : 0,
  );
}

/** How a subscriber gets on the network, in words. */
export const ACCESS_LABELS: Record<string, string> = {
  pppoe: "PPPoE",
  hotspot: "Hotspot",
};

/** How a subscriber is physically connected, in words. */
export const CONNECTION_LABELS: Record<string, string> = {
  fiber: "Fibre",
  wireless: "Wireless",
  fixed_wireless: "Fixed wireless",
};

export interface AccessMix {
  /** PPPoE against hotspot, over the live connections. */
  accessTypes: Array<{ label: string; count: number }>;
  /** Fibre, wireless and fixed wireless, over the live connections. */
  connectionTypes: Array<{ label: string; count: number }>;
  /** The live connections counted altogether. */
  live: number;
}

/**
 * How the subscribers get on the network.
 *
 * Counted over the LIVE subscriptions — active and grace — because a
 * subscription that ended last month is not on the network now, and its
 * connection type is a memory rather than a fact.
 *
 * A null connection type is counted as "Not classified" rather than being
 * dropped. A line nobody has classified is still a line, and hiding it
 * makes the total wrong.
 */
export function accessMix(subs: SubscriptionSnapshot[]): AccessMix {
  const live = subs.filter(
    (s) => s.status === "active" || s.status === "grace",
  );

  const access = new Map<string, number>();
  const connection = new Map<string, number>();

  for (const s of live) {
    const accessKey = s.accessType ?? "unclassified";
    access.set(
      accessKey,
      (access.get(accessKey) ?? 0) + 1,
    );

    const connectionKey = s.connectionType ?? "unclassified";
    connection.set(
      connectionKey,
      (connection.get(connectionKey) ?? 0) + 1,
    );
  }

  return {
    accessTypes: [...access.entries()]
      .map(([key, count]) => ({
        label: ACCESS_LABELS[key] ?? key,
        count,
      }))
      .sort((a, b) => b.count - a.count),
    connectionTypes: [...connection.entries()]
      .map(([key, count]) => ({
        label: CONNECTION_LABELS[key] ?? key,
        count,
      }))
      .sort((a, b) => b.count - a.count),
    live: live.length,
  };
}

// ---------------------------------------------------------------------------
// Data against the cap
// ---------------------------------------------------------------------------

export interface UsageRow {
  subscriptionId: string;
  planName: string;
  usedBytes: bigint;
  /** The plan's data cap. Zero means there is no cap to compare against. */
  capBytes: bigint;
}

export interface CapBucket {
  label: string;
  count: number;
}

export interface CapUsage {
  buckets: CapBucket[];
  /** The subscribers with a cap, counted once each. */
  subscribers: number;
  /** Subscribers whose plan has no cap — there is nothing to compare them to. */
  uncapped: number;
  totalBytes: bigint;
  averageBytes: bigint;
  /** The average percentage of the cap used. */
  averagePercent: number;
  /** The middle subscriber's percentage of the cap used. */
  medianPercent: number;
  /** How many went over their cap. */
  overCap: number;
  /** How many are within a quarter of their cap. */
  nearCap: number;
}

/**
 * The buckets, in the order an operator reads them.
 *
 * "Over 100%" is last and is the one that matters, so it is the one the
 * panel colours. The first four say how the book is spread; the last says
 * how many bills are about to be disputed.
 */
const CAP_BANDS: Array<{ label: string; from: number; to: number }> = [
  { label: "Under 25%", from: 0, to: 25 },
  { label: "25-50%", from: 25, to: 50 },
  { label: "50-75%", from: 50, to: 75 },
  { label: "75-100%", from: 75, to: 100 },
  { label: "Over 100%", from: 100, to: Infinity },
];

/**
 * How much of what they bought, each subscriber has used.
 *
 * A DISTRIBUTION, NOT A TOTAL.
 *
 * The total says the network carried a lot of data. The distribution says
 * how many subscribers are about to be throttled, which is the number the
 * operator can act on — and it is the number that decides whether the next
 * thing to fix is the package or the fair-use policy.
 *
 * Several rollups for one subscriber are added together first: a subscriber
 * metered twice in a period used that much data in that period, and
 * counting them twice would put one heavy user in two buckets at once.
 */
export function capUsageDistribution(rows: UsageRow[]): CapUsage {
  const bySubscriber = new Map<
    string,
    { planName: string; usedBytes: bigint; capBytes: bigint }
  >();

  for (const row of rows) {
    const existing = bySubscriber.get(row.subscriptionId);
    if (existing) {
      existing.usedBytes += row.usedBytes;
    } else {
      bySubscriber.set(row.subscriptionId, {
        planName: row.planName,
        usedBytes: row.usedBytes,
        capBytes: row.capBytes,
      });
    }
  }

  const buckets: CapBucket[] = CAP_BANDS.map((band) => ({
    label: band.label,
    count: 0,
  }));

  const percentages: number[] = [];
  let uncapped = 0;
  let totalBytes = 0n;

  for (const entry of bySubscriber.values()) {
    totalBytes += entry.usedBytes;

    if (entry.capBytes <= 0n) {
      uncapped += 1;
      continue;
    }

    const percent = Number((entry.usedBytes * 10000n) / entry.capBytes) / 100;
    percentages.push(percent);

    const index = CAP_BANDS.findIndex(
      (band) => percent >= band.from && percent < band.to,
    );
    if (index >= 0) buckets[index]!.count += 1;
  }

  percentages.sort((a, b) => a - b);
  const middle = Math.floor(percentages.length / 2);
  const medianPercent =
    percentages.length === 0
      ? 0
      : percentages.length % 2 === 1
        ? percentages[middle]!
        : (percentages[middle - 1]! + percentages[middle]!) / 2;

  const subscribers = percentages.length;
  const averageBytes =
    subscribers === 0 ? 0n : totalBytes / BigInt(subscribers);

  return {
    buckets,
    subscribers,
    uncapped,
    totalBytes,
    averageBytes,
    averagePercent:
      percentages.length === 0
        ? 0
        : percentages.reduce((s, v) => s + v, 0) / percentages.length,
    medianPercent,
    overCap: percentages.filter((p) => p >= 100).length,
    nearCap: percentages.filter((p) => p >= 75).length,
  };
}

// ---------------------------------------------------------------------------
// Prepaid vouchers
// ---------------------------------------------------------------------------

export interface VoucherSnapshot {
  /** unused | active | expired | disabled */
  status: string;
  priceMinor: bigint;
  accessType: string;
  createdAt: Date;
  /** When it was redeemed, if it was. */
  redeemedAt: Date | null;
}

export interface VoucherDay {
  /** "2026-11-07" */
  day: string;
  count: number;
  valueMinor: bigint;
}

export interface VoucherSummary {
  total: number;
  /** Made, and not sold yet. */
  onShelfCount: number;
  onShelfValue: bigint;
  /** Sold. */
  redeemedCount: number;
  redeemedValue: bigint;
  expiredCount: number;
  expiredValue: bigint;
  disabledCount: number;
  disabledValue: bigint;
  /** Sold in the last seven days. */
  soldLast7Count: number;
  soldLast7Value: bigint;
  /** Sold in the last thirty days. */
  soldLast30Count: number;
  soldLast30Value: bigint;
  /** One row per day for the last fourteen days, oldest first. */
  byDay: VoucherDay[];
}

function dayKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(
    2,
    "0",
  )}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/**
 * The hotspot shelf.
 *
 * A voucher is stock, not revenue: it is money when it is REDEEMED. So the
 * summary counts the shelf and the sales separately, and the window counts
 * are about redemptions rather than about when the code was printed.
 */
export function voucherSummary(
  vouchers: VoucherSnapshot[],
  now: Date = new Date(),
): VoucherSummary {
  const summary: VoucherSummary = {
    total: vouchers.length,
    onShelfCount: 0,
    onShelfValue: 0n,
    redeemedCount: 0,
    redeemedValue: 0n,
    expiredCount: 0,
    expiredValue: 0n,
    disabledCount: 0,
    disabledValue: 0n,
    soldLast7Count: 0,
    soldLast7Value: 0n,
    soldLast30Count: 0,
    soldLast30Value: 0n,
    byDay: [],
  };

  const days = new Map<string, VoucherDay>();
  const windowStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );

  for (let i = 13; i >= 0; i--) {
    const day = new Date(windowStart);
    day.setUTCDate(day.getUTCDate() - i);
    days.set(dayKey(day), { day: dayKey(day), count: 0, valueMinor: 0n });
  }

  for (const voucher of vouchers) {
    switch (voucher.status) {
      case "unused":
        summary.onShelfCount += 1;
        summary.onShelfValue += voucher.priceMinor;
        break;
      case "active":
        summary.redeemedCount += 1;
        summary.redeemedValue += voucher.priceMinor;
        break;
      case "expired":
        summary.expiredCount += 1;
        summary.expiredValue += voucher.priceMinor;
        break;
      default:
        summary.disabledCount += 1;
        summary.disabledValue += voucher.priceMinor;
        break;
    }

    if (voucher.redeemedAt === null) continue;

    const age = now.getTime() - voucher.redeemedAt.getTime();
    if (age <= 7 * DAY) {
      summary.soldLast7Count += 1;
      summary.soldLast7Value += voucher.priceMinor;
    }
    if (age <= 30 * DAY) {
      summary.soldLast30Count += 1;
      summary.soldLast30Value += voucher.priceMinor;
    }

    const day = days.get(dayKey(voucher.redeemedAt));
    if (day) {
      day.count += 1;
      day.valueMinor += voucher.priceMinor;
    }
  }

  summary.byDay = [...days.values()];

  return summary;
}

// ---------------------------------------------------------------------------
// Words
//
// THE READING OF THE DATA.
//
// Every panel on the dashboard ends in one sentence that says what the
// numbers mean, in the order a person would say it. It is computed here,
// from the same rows the charts are drawn from, so it cannot disagree with
// them.
//
// The rule is that the sentence is made of facts the reader can check. It
// does not say "great" or "concerning" — it says how much, how many, and
// how old. An operator who disagrees with the reading can disagree with
// the numbers underneath it, which is the only kind of disagreement worth
// having.
// ---------------------------------------------------------------------------

/**
 * A count with the word that goes with it.
 *
 * "1 invoice", "3 invoices". English plurals are not a rule you can
 * compute, so the irregular ones are passed in.
 */
export function plural(
  count: number,
  singular: string,
  pluralForm?: string,
): string {
  return `${count} ${count === 1 ? singular : (pluralForm ?? `${singular}s`)}`;
}

/**
 * Money for a sentence.
 *
 * "KES 1,500.00" is a figure for a table. In a sentence, with the cents
 * already known to be zero, the cents are noise: "KES 1,500" reads
 * faster and says the same thing.
 */
export function formatMoneyShort(minor: bigint, currency = "KES"): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / 100n;
  const cents = abs % 100n;
  const symbol = currency === "KES" ? "KES " : `${currency} `;
  const figure =
    cents === 0n
      ? whole.toLocaleString("en-KE")
      : `${whole.toLocaleString("en-KE")}.${String(cents).padStart(2, "0")}`;
  return `${negative ? "-" : ""}${symbol}${figure}`;
}

/**
 * A quantity of data, in the biggest unit that keeps it readable.
 *
 * "2.9 TB" rather than "2,960,983,588,864 bytes", and never "3 TB" when
 * the true figure is 2.9 — rounding traffic up is how a network looks
 * busier than it is.
 */
export function formatBytes(bytes: bigint): string {
  const units: Array<{ label: string; factor: bigint }> = [
    { label: "TB", factor: 1024n ** 4n },
    { label: "GB", factor: 1024n ** 3n },
    { label: "MB", factor: 1024n ** 2n },
    { label: "KB", factor: 1024n },
  ];

  for (const unit of units) {
    if (bytes >= unit.factor) {
      const value = Number((bytes * 100n) / unit.factor) / 100;
      return `${value.toLocaleString("en-KE", { maximumFractionDigits: 2 })} ${unit.label}`;
    }
  }

  return `${bytes.toString()} B`;
}

/**
 * An ageing bucket, in words.
 *
 * "31-60 days" is a code. "31 to 60 days" is something an operator says
 * out loud to a customer.
 */
function ageBucketProse(label: string): string {
  return label.replace("-", " to ").replace("90+", "over 90");
}

/**
 * THE CASH READING.
 *
 * The example the owner gave:
 *
 *   "Collected 96% of what was billed. The KES 1,500 still owing is one
 *   invoice, 45 days late."
 *
 * Every number in it comes from the rows.
 */
export function readCashPosition(cash: CashPosition): string {
  if (cash.billedMinor === 0n) {
    return "Nothing has been billed yet, so there is no cash to read.";
  }

  if (cash.outstandingMinor === 0n) {
    return `Everything billed has been collected — ${formatMoneyShort(
      cash.collectedMinor,
    )} in, nothing outstanding.`;
  }

  const rate = Math.round(cash.collectionRatePercent);
  const owing = `The ${formatMoneyShort(
    cash.outstandingMinor,
  )} still owing is ${plural(cash.unpaidInvoiceCount, "invoice")}`;

  const lateness =
    cash.oldestUnpaidDays > 0
      ? cash.unpaidInvoiceCount === 1
        ? `, ${plural(cash.oldestUnpaidDays, "day")} late`
        : `, the oldest ${plural(cash.oldestUnpaidDays, "day")} late`
      : ", not yet due";

  return `Collected ${rate}% of what was billed (${formatMoneyShort(
    cash.collectedMinor,
  )} of ${formatMoneyShort(cash.billedMinor)}). ${owing}${lateness}.`;
}

/**
 * THE REVENUE READING.
 *
 * What the book is worth now, against what it was worth at the start of
 * the window.
 */
export function readRevenueTrend(series: RevenuePoint[]): string {
  const first = series[0];
  const last = series[series.length - 1];
  if (!first || !last) return "";

  if (first.mrrMinor === 0n) {
    return `Recurring revenue is now ${formatMoneyShort(
      last.mrrMinor,
    )} a month, across ${plural(last.payingSubscribers, "paying subscriber")}.`;
  }

  const times = Number(last.mrrMinor) / Number(first.mrrMinor);
  const factor =
    times >= 10 ? `${Math.round(times)}×` : `${times.toFixed(1)}×`;

  return `Recurring revenue ${last.mrrMinor >= first.mrrMinor ? "grew" : "fell"} from ${formatMoneyShort(
    first.mrrMinor,
  )} in ${monthLabel(first.month)} to ${formatMoneyShort(
    last.mrrMinor,
  )} in ${monthLabel(last.month)} — ${factor} in ${plural(
    series.length,
    "month",
  )}, across ${plural(last.payingSubscribers, "paying subscriber")}.`;
}

/**
 * THE ARPU READING.
 *
 * ARPU is the number that says whether growth is worth anything. A book
 * that doubles while ARPU halves has not doubled.
 */
export function readArpuTrend(series: RevenuePoint[]): string {
  const first = series[0];
  const last = series[series.length - 1];
  if (!first || !last) return "";

  if (last.arpuMinor === first.arpuMinor) {
    return `Average revenue per subscriber has held at ${formatMoneyShort(
      last.arpuMinor,
    )} since ${monthLabel(first.month)}.`;
  }

  if (last.arpuMinor < first.arpuMinor) {
    return `Average revenue per subscriber has fallen from ${formatMoneyShort(
      first.arpuMinor,
    )} to ${formatMoneyShort(
      last.arpuMinor,
    )} as the book grew from ${plural(
      first.payingSubscribers,
      "subscriber",
    )} to ${plural(
      last.payingSubscribers,
      "subscriber",
    )} — the growth has come from cheaper lines.`;
  }

  return `Average revenue per subscriber has risen from ${formatMoneyShort(
    first.arpuMinor,
  )} to ${formatMoneyShort(
    last.arpuMinor,
  )} as the book grew from ${plural(
    first.payingSubscribers,
    "subscriber",
  )} to ${plural(last.payingSubscribers, "subscriber")}.`;
}

/**
 * THE ARREARS READING.
 *
 * How much, how many, and how old. The bucket it sits in is the last
 * thing said, because it is the thing an operator decides on.
 */
export function readArrearsAgeing(
  buckets: ArrearsBucket[],
  oldestDays: number,
): string {
  const total = buckets.reduce((s, b) => s + b.amountMinor, 0n);
  if (total === 0n) {
    return "Nothing is outstanding — every invoice raised has been settled.";
  }

  const count = buckets.reduce((s, b) => s + b.count, 0);
  const worst = [...buckets].reverse().find((b) => b.count > 0);

  const sentence = `${formatMoneyShort(total)} is still owing: ${plural(
    count,
    "invoice",
  )}, ${plural(oldestDays, "day")} late.`;

  if (!worst) return sentence;

  return `${sentence} It is all in the ${ageBucketProse(worst.label)} bucket.`;
}

/**
 * THE GROWTH READING.
 *
 * Who joined, who left, and what that leaves.
 */
export function readSubscriberGrowth(
  series: Array<{ month: string; added: number; churned: number; net: number }>,
): string {
  const first = series[0];
  const last = series[series.length - 1];
  if (!first || !last) return "";

  const added = series.reduce((s, m) => s + m.added, 0);
  const churned = series.reduce((s, m) => s + m.churned, 0);
  const net = added - churned;

  return `Since ${monthLabel(first.month)}, ${plural(
    added,
    "subscriber",
  )} joined and ${plural(churned, "subscriber")} left — net ${
    net >= 0 ? "+" : ""
  }${net}. In ${monthLabel(last.month)}, ${plural(
    last.added,
    "subscriber",
  )} joined and ${plural(last.churned, "subscriber")} left.`;
}

/**
 * THE STATE READING.
 *
 * How the book divides up, in the order an operator cares: the ones
 * paying, the ones being tried, the ones held, the ones gone.
 */
export function readStateMix(mix: StateMix): string {
  if (mix.total === 0) {
    return "There are no subscriptions yet.";
  }

  const parts: string[] = [];
  if (mix.active > 0) parts.push(`${mix.active} paying`);
  if (mix.trial > 0) parts.push(`${mix.trial} on a free trial`);
  if (mix.suspended > 0) parts.push(`${mix.suspended} suspended`);
  if (mix.expired > 0) parts.push(`${mix.expired} expired`);
  if (mix.cancelled > 0) parts.push(`${mix.cancelled} gone`);

  const rest = parts.slice(1).join(", ");

  return `${mix.active} of ${plural(
    mix.total,
    "subscription",
  )} ${mix.total === 1 ? "is" : "are"} paying.${
    rest ? ` ${rest}.` : ""
  }`;
}

/**
 * THE PLAN READING.
 *
 * The plan that carries the most subscribers, and what it is worth. The
 * gap between the two shares is the whole point: a plan can be popular
 * and cheap at the same time.
 */
export function readPlanMix(rows: PlanMixRow[]): string {
  if (rows.length === 0) return "There is no revenue-bearing plan yet.";

  const totalSubscribers = rows.reduce((s, r) => s + r.subscribers, 0);
  const totalMrr = rows.reduce((s, r) => s + r.mrrMinor, 0n);

  const busiest = [...rows].sort(
    (a, b) => b.subscribers - a.subscribers,
  )[0]!;

  if (rows.length === 1 || totalMrr === 0n) {
    return `${busiest.plan} carries all ${plural(
      busiest.subscribers,
      "paying subscriber",
    )}, worth ${formatMoneyShort(busiest.mrrMinor)} a month.`;
  }

  const subscriberShare = Math.round(
    (busiest.subscribers / totalSubscribers) * 100,
  );
  const revenueShare = Math.round(
    Number((busiest.mrrMinor * 100n) / totalMrr),
  );

  return `${busiest.plan} carries ${plural(
    busiest.subscribers,
    "subscriber",
  )} — ${subscriberShare}% of the paying base but ${revenueShare}% of the revenue.`;
}

/**
 * THE CONNECTION READING.
 */
export function readAccessMix(mix: AccessMix): string {
  if (mix.live === 0) {
    return "There are no live connections to describe.";
  }

  const access = mix.accessTypes
    .map((a) => `${a.count} ${a.label}`)
    .join(", ");
  const connection = mix.connectionTypes
    .map((c) => `${c.count} ${c.label}`)
    .join(", ");

  const oneLink = mix.connectionTypes.length === 1;

  return `${plural(mix.live, "live connection")} on the network: ${access}. By medium: ${connection}${
    oneLink && mix.connectionTypes[0]!.count === mix.live
      ? " — every one of them the same way."
      : "."
  }`;
}

/**
 * THE USAGE READING.
 *
 * How many are about to be throttled, and where the middle of the book
 * sits.
 */
export function readCapUsage(usage: CapUsage): string {
  if (usage.subscribers === 0) {
    return "Nothing has been metered yet.";
  }

  const over =
    usage.overCap === 0
      ? "None of them have gone over their cap."
      : `${usage.overCap} of the ${plural(
          usage.subscribers,
          "metered subscriber",
        )} ${usage.overCap === 1 ? "has" : "have"} gone over their monthly cap.`;

  return `${over} The middle subscriber has used ${Math.round(
    usage.medianPercent,
  )}% of what they bought.`;
}

/**
 * THE TRAFFIC READING.
 */
export function readTraffic(usage: CapUsage): string {
  if (usage.subscribers === 0) {
    return "No traffic has been recorded.";
  }

  return `${formatBytes(usage.totalBytes)} moved this period — ${formatBytes(
    usage.averageBytes,
  )} per metered subscriber on average.`;
}

/**
 * THE HOTSPOT READING.
 */
export function readVouchers(summary: VoucherSummary): string {
  if (summary.total === 0) {
    return "No prepaid vouchers have been made yet.";
  }

  const sold = `${plural(
    summary.redeemedCount,
    "voucher",
  )} of ${summary.total} ${summary.redeemedCount === 1 ? "has" : "have"} been redeemed, for ${formatMoneyShort(
    summary.redeemedValue,
  )}.`;

  const shelf =
    summary.onShelfCount > 0
      ? ` ${plural(summary.onShelfCount, "voucher")} worth ${formatMoneyShort(
          summary.onShelfValue,
        )} ${summary.onShelfCount === 1 ? "is" : "are"} still on the shelf.`
      : "";

  const lost =
    summary.expiredCount > 0
      ? ` ${plural(summary.expiredCount, "voucher")} ${
          summary.expiredCount === 1 ? "has" : "have"
        } expired.`
      : "";

  return `${sold}${shelf}${lost}`;
}

/**
 * THE HOTSPOT REVENUE READING.
 */
export function readHotspotRevenue(summary: VoucherSummary): string {
  if (summary.redeemedCount === 0) {
    return "No prepaid voucher has been redeemed yet.";
  }

  return `Prepaid vouchers brought in ${formatMoneyShort(
    summary.soldLast7Value,
  )} in the last seven days across ${plural(
    summary.soldLast7Count,
    "redemption",
  )}, and ${formatMoneyShort(summary.soldLast30Value)} in the last thirty days.`;
}

// ---------------------------------------------------------------------------
// Billed against collected, month by month
// ---------------------------------------------------------------------------

export interface CollectionMonth {
  month: string;
  /** What was raised in that month. */
  billedMinor: bigint;
  /** What landed in that month. */
  collectedMinor: bigint;
  /** The difference between the two. */
  gapMinor: bigint;
}

/**
 * What was billed against what was collected, month by month.
 *
 * TWO DIFFERENT MONTHS, WHICH IS THE POINT.
 *
 * An invoice is billed in the month it was raised; the money for it can
 * land in that month or the next one. Putting the two on the same axis is
 * how a gap becomes visible — a month where the collected bar is shorter
 * than the billed bar is a month where money is still in the air.
 *
 * An invoice with no issue date is counted in the month it was DUE,
 * because for an operator who bills late that is the month they think of
 * it as.
 */
export function collectionsByMonth(
  invoices: InvoiceSnapshot[],
  payments: PaymentSnapshot[],
  months = 6,
  now: Date = new Date(),
): CollectionMonth[] {
  const monthsOut: CollectionMonth[] = [];

  for (let i = months - 1; i >= 0; i--) {
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1),
    );
    const monthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1),
    );
    const month = `${monthStart.getUTCFullYear()}-${String(
      monthStart.getUTCMonth() + 1,
    ).padStart(2, "0")}`;

    const billedMinor = invoices
      .filter((inv) => {
        const date = inv.issuedAt ?? inv.dueAt;
        return date >= monthStart && date < monthEnd;
      })
      .reduce((s, inv) => s + inv.amountMinor, 0n);

    const collectedMinor = payments
      .filter((p) => !p.reversed && p.paidAt >= monthStart && p.paidAt < monthEnd)
      .reduce((s, p) => s + p.amountMinor, 0n);

    monthsOut.push({
      month,
      billedMinor,
      collectedMinor,
      gapMinor: billedMinor - collectedMinor,
    });
  }

  return monthsOut;
}

/**
 * THE COLLECTIONS READING.
 */
export function readCollectionsByMonth(series: CollectionMonth[]): string {
  const billed = series.reduce((s, m) => s + m.billedMinor, 0n);
  const collected = series.reduce((s, m) => s + m.collectedMinor, 0n);
  const gap = billed - collected;

  if (billed === 0n) {
    return "Nothing has been billed yet.";
  }

  const billingMonths = series.filter((m) => m.billedMinor > 0n);
  const when =
    billingMonths.length === 1
      ? `in ${monthLabel(billingMonths[0]!.month)}`
      : `over the last ${billingMonths.length} months`;

  return `${formatMoneyShort(billed)} was billed ${when} and ${formatMoneyShort(
    collected,
  )} of it has landed${
    gap > 0n ? `, leaving ${formatMoneyShort(gap)} outstanding` : ""
  }.`;
}

// ---------------------------------------------------------------------------
// The book over time
// ---------------------------------------------------------------------------

export interface SubscriberPoint {
  month: string;
  /** Every subscription alive at the end of that month. */
  total: number;
  /** The paying ones among them. */
  paying: number;
}

/**
 * Was this subscription alive at the end of a month?
 *
 * Alive means: it had joined by the end of that month and it had not left
 * by the end of that month. A subscription that left on the tenth is gone
 * at the end of that month and was there at the end of the one before.
 */
function aliveAt(s: SubscriptionSnapshot, monthEnd: Date): boolean {
  if (s.startedAt >= monthEnd) return false;
  if (s.endedAt !== null && s.endedAt < monthEnd) return false;
  return true;
}

/**
 * Was this subscription paying at the end of a month?
 *
 * THE RULE, AND WHY IT IS THE RULE
 *
 * The platform only knows each subscription's CURRENT status. A
 * subscription that was cancelled last month says "cancelled" today, but
 * it was paying for every month before it left — and a chart that showed
 * it as not-paying for those months would be a chart of the present
 * wearing the past's clothes.
 *
 * So the END DATE decides when a departure took effect, and the status
 * only decides for a subscription that is still running:
 *
 *   * one that has ended was paying right up until it ended
 *   * one that is still running is paying unless it is expired or
 *     cancelled, which are the two states that mean "not paying"
 *   * a trial is never paying
 */
function payingAt(s: SubscriptionSnapshot, monthEnd: Date): boolean {
  if (s.isTrial) return false;
  if (!aliveAt(s, monthEnd)) return false;
  if (s.endedAt !== null) return true;
  return s.status === "active" || s.status === "grace" || s.status === "suspended";
}

/**
 * The book, month by month: how many subscriptions there were, and how
 * many of them were paying.
 */
export function subscriberSeries(
  subs: SubscriptionSnapshot[],
  months = 6,
  now: Date = new Date(),
): SubscriberPoint[] {
  const out: SubscriberPoint[] = [];

  for (let i = months - 1; i >= 0; i--) {
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1),
    );
    const monthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1),
    );
    const month = `${monthStart.getUTCFullYear()}-${String(
      monthStart.getUTCMonth() + 1,
    ).padStart(2, "0")}`;

    const alive = subs.filter((s) => aliveAt(s, monthEnd));

    out.push({
      month,
      total: alive.length,
      paying: alive.filter((s) => payingAt(s, monthEnd)).length,
    });
  }

  return out;
}

/**
 * THE BOOK READING.
 */
export function readSubscriberSeries(series: SubscriberPoint[]): string {
  const first = series[0];
  const last = series[series.length - 1];
  if (!first || !last) return "";

  const change = last.total - first.total;

  return `The book has ${
    change >= 0 ? "grown" : "shrunk"
  } from ${plural(first.total, "subscription")} in ${monthLabel(
    first.month,
  )} to ${plural(last.total, "subscription")} now, ${last.paying} of them paying.`;
}

/**
 * THE REVENUE CONCENTRATION READING.
 *
 * How much of the revenue rests on one package. A book where one package
 * carries half the money is a book with one plan to get right.
 */
export function readRevenueConcentration(rows: PlanMixRow[]): string {
  if (rows.length === 0) return "There is no revenue-bearing plan yet.";

  const total = rows.reduce((s, r) => s + r.mrrMinor, 0n);
  if (total === 0n) return "There is no revenue yet.";

  const top = [...rows].sort((a, b) =>
    b.mrrMinor > a.mrrMinor ? 1 : b.mrrMinor < a.mrrMinor ? -1 : 0,
  )[0]!;

  const share = Math.round(Number((top.mrrMinor * 100n) / total));

  return `${formatMoneyShort(top.mrrMinor)} a month — ${share}% of the revenue — comes from ${top.plan}${
    rows.length > 1 ? `, with the rest spread across ${rows.length - 1} other package${rows.length > 2 ? "s" : ""}` : ""
  }.`;
}
