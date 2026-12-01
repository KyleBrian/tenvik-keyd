/**
 * The analytics the board asks about.
 *
 * lib/analytics.ts answers the operator's questions: what is the MRR, who
 * owes what, how much did we collect. This module answers the questions
 * that get asked in a board meeting, and which were not answerable at all:
 *
 *   - What is our CHURN rate, by logo and by revenue?
 *   - What will MRR be in three months if nothing changes?
 *   - What is a customer worth over their lifetime, and how long does it
 *     take to pay back what it cost to acquire them?
 *   - Did the dunning campaign recover money, or did it just annoy people?
 *   - How long does it take us to collect an invoice?
 *
 * WHY A SEPARATE MODULE
 *
 * Because these are a different SHAPE of calculation. The dashboard
 * analytics are current-state snapshots: one number, computed over one
 * table. These are TIME SERIES: a number per month, over a cohort, with
 * the arithmetic depending on a window that moves.
 *
 * The time-series ones have one property that makes them dangerous: they
 * are computed from data that is itself incomplete. A subscription that
 * churned yesterday is in this month's cohort. A subscription that
 * churned today is in this month's cohort AND will be in next month's
 * cohort as a customer who was there at the start of the period. Getting
 * that boundary wrong is the difference between a churn rate of 4% and
 * one of 11%, and it is invisible unless the boundary is stated.
 *
 * So every function here says which boundary it uses, and they all use
 * the same one: a subscription that ended during a month counts as churn
 * in THAT month, and only that month.
 *
 * PURE FUNCTIONS
 *
 * As in lib/analytics.ts: no database access here. The caller fetches the
 * rows and passes them in. That is what makes the arithmetic testable
 * without a database, and the arithmetic is the part that is easy to get
 * wrong.
 */

export const DAY = 24 * 60 * 60 * 1000;

/**
 * A month, as a comparable key.
 *
 * "2026-01" for January 2026. The key sorts correctly as a string, which
 * is what makes a series of them usable as a chart's x-axis without any
 * further work.
 */
export function monthKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * The first moment of a month, in UTC.
 */
export function monthStart(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
  );
}

/**
 * The first moment of the month AFTER a date's month.
 */
export function nextMonthStart(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1),
  );
}

/**
 * The subscription, as the analytics need it.
 *
 * A wider snapshot than the dashboard's, because these calculations need
 * the start and the end, and the plan's price at both.
 */
export interface CohortSubscription {
  id: string;
  status: string;
  /** The price, in minor units per billing period. */
  priceMinor: bigint;
  startedAt: Date;
  endedAt: Date | null;
  isTrial: boolean;
  planName: string;
  /** The month the subscription started. */
  cohort: string;
  /**
   * How much the platform spent to acquire this subscriber.
   *
   * Zero when the operator does not track acquisition cost, which is the
   * normal case. The payback figures then say "not tracked" rather than
   * inventing a number.
   */
  acquisitionCostMinor?: bigint;
}

/**
 * A churn measurement.
 */
export interface ChurnResult {
  /** The logo churn rate: subscribers lost ÷ subscribers at risk. */
  logoChurnPercent: number;
  /** The revenue churn rate: MRR lost ÷ MRR at risk. */
  revenueChurnPercent: number;
  /** How many subscribers churned. */
  churned: number;
  /** How many subscribers could have churned. */
  atRisk: number;
  /** How much MRR was lost. */
  mrrLostMinor: bigint;
  /** How much MRR was at risk. */
  mrrAtRiskMinor: bigint;
  /** The net change, for the growth line. */
  added: number;
}

/**
 * Is this subscription earning revenue right now?
 */
export function isEarning(s: CohortSubscription): boolean {
  return (
    (s.status === "active" || s.status === "grace") && !s.isTrial
  );
}

/**
 * Was this subscription alive at the start of a month?
 *
 * This is the boundary question, and it is where churn maths usually goes
 * wrong.
 *
 * A subscription that started on the 15th of the month is NOT "at risk"
 * for that month — it had no chance to churn before the month began, and
 * counting it as at-risk makes the churn rate look better than it is. It
 * is counted from the NEXT month, when it had a full month to leave.
 *
 * A subscription that ended during the month IS churned in that month. It
 * was there at the start and it is gone now, and the month is when it
 * left.
 */
export function wasActiveAtMonthStart(
  s: CohortSubscription,
  month: Date,
): boolean {
  const start = monthStart(month);
  const end = nextMonthStart(month);

  if (s.startedAt.getTime() >= start.getTime()) return false;
  if (s.endedAt && s.endedAt.getTime() < start.getTime()) return false;
  if (s.endedAt && s.endedAt.getTime() >= end.getTime()) {
    // Ended after this month began but the month is not finished yet —
    // treat it as still active for this month's at-risk count.
    return true;
  }
  return true;
}

/**
 * Did this subscription churn during a month?
 *
 * Ended during the month, and the end is a real departure rather than a
 * pause.
 */
export function churnedInMonth(
  s: CohortSubscription,
  month: Date,
): boolean {
  if (!s.endedAt) return false;

  const start = monthStart(month).getTime();
  const end = nextMonthStart(month).getTime();

  if (s.endedAt.getTime() < start || s.endedAt.getTime() >= end) {
    return false;
  }

  return (
    s.status === "cancelled" ||
    s.status === "terminated" ||
    s.status === "expired"
  );
}

/**
 * Was this subscription added during a month?
 */
export function addedInMonth(
  s: CohortSubscription,
  month: Date,
): boolean {
  const start = monthStart(month).getTime();
  const end = nextMonthStart(month).getTime();
  return s.startedAt.getTime() >= start && s.startedAt.getTime() < end;
}

/**
 * Churn for one month.
 *
 * The denominator is the subscriptions that were ALIVE at the start of the
 * month and are old enough to have had a chance to leave. Trials are
 * excluded, because a free trial that lapses is not churn — it was never
 * a customer.
 */
export function churnForMonth(
  subs: CohortSubscription[],
  month: Date,
): ChurnResult {
  const eligible = subs.filter(
    (s) => !s.isTrial && wasActiveAtMonthStart(s, month),
  );

  const churned = eligible.filter((s) => churnedInMonth(s, month));

  const mrrAtRiskMinor = eligible
    .filter((s) => !churned.includes(s))
    .reduce((sum, s) => sum + s.priceMinor, 0n);

  const mrrLostMinor = churned.reduce((sum, s) => sum + s.priceMinor, 0n);

  const added = subs.filter((s) => addedInMonth(s, month)).length;

  return {
    logoChurnPercent:
      eligible.length === 0
        ? 0
        : (churned.length / eligible.length) * 100,
    revenueChurnPercent:
      mrrAtRiskMinor === 0n
        ? 0
        : Number(
            (mrrLostMinor * 10000n) / mrrAtRiskMinor,
          ) / 100,
    churned: churned.length,
    atRisk: eligible.length,
    mrrLostMinor,
    mrrAtRiskMinor,
    added,
  };
}

/**
 * A churn series, month by month.
 *
 * This is the number every ISP reports, and the one the platform could
 * not produce before.
 */
export function churnSeries(
  subs: CohortSubscription[],
  months: number,
  now: Date = new Date(),
): Array<ChurnResult & { month: string }> {
  const out: Array<ChurnResult & { month: string }> = [];

  for (let i = months - 1; i >= 0; i--) {
    const month = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1),
    );
    out.push({ month: monthKey(month), ...churnForMonth(subs, month) });
  }

  return out;
}

// ---------------------------------------------------------------------------
// Forecast
// ---------------------------------------------------------------------------

/**
 * A forecast of the recurring revenue.
 */
export interface ForecastPoint {
  month: string;
  /** The committed revenue for that month. */
  committedMinor: bigint;
  /** The revenue if nothing churns and nothing new is added. */
  atRiskMinor: bigint;
  /** The revenue if the historical churn rate continues. */
  projectedMinor: bigint;
}

/**
 * Forecast the recurring revenue forward.
 *
 * The three numbers are three different questions:
 *
 *   COMMITTED — what the platform will actually bill, from the
 *   subscriptions that exist now and are due to renew. This is the
 *   number an operator can promise, because it depends on nothing
 *   behaving unexpectedly.
 *
 *   AT RISK — committed, plus what would arrive if every subscriber
 *   renewed. It is the ceiling.
 *
 *   PROJECTED — committed, adjusted by the historical churn rate. This is
 *   the number to plan against, and it is the one that is a guess, so it
 *   is presented as a projection and not as a forecast of fact.
 *
 * The projection uses the CHURN RATE, not the churn COUNT, because a
 * month with more subscribers churns more people without being any less
 * healthy. Using the count would make a growing ISP look like it is
 * losing subscribers.
 */
export function forecastMrr(
  subs: CohortSubscription[],
  months: number,
  now: Date = new Date(),
): ForecastPoint[] {
  // The churn rate is measured over the months that have actually
  // happened, and averaged.
  const history = churnSeries(subs, 6, now);
  const measured = history.filter((point) => point.atRisk > 0);

  const averageChurn =
    measured.length === 0
      ? 0
      : measured.reduce((sum, point) => sum + point.logoChurnPercent, 0) /
        measured.length;

  const retention = Math.max(0, 1 - averageChurn / 100);

  // The current book, by what it is worth per month.
  const earning = subs.filter(isEarning);

  let running = earning.reduce((sum, s) => sum + s.priceMinor, 0n);
  const currentTotal = running;

  const out: ForecastPoint[] = [];

  for (let i = 1; i <= months; i++) {
    const month = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1),
    );

    // The committed revenue falls as the subscriptions that are already
    // due to end drop out. Each subscription is assumed to last for the
    // length of its billing period.
    const committed = earning
      .filter((s) => {
        const periodEnd = s.endedAt ?? nextMonthStart(now);
        return periodEnd.getTime() >= nextMonthStart(now).getTime();
      })
      .reduce((sum, s) => sum + s.priceMinor, 0n);

    const projected = BigInt(Math.round(Number(running) * retention));

    out.push({
      month: monthKey(month),
      committedMinor: committed,
      atRiskMinor: currentTotal,
      projectedMinor: projected,
    });

    running = projected;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Lifetime value
// ---------------------------------------------------------------------------

/**
 * The value of a customer over their lifetime.
 */
export interface LifetimeValue {
  /** The average revenue a customer generates over their life. */
  ltvMinor: bigint;
  /** How many months the average customer stays. */
  averageLifetimeMonths: number;
  /** The months of revenue it takes to recover the acquisition cost. */
  paybackMonths: number | null;
  /** Whether the acquisition cost is known at all. */
  acquisitionTracked: boolean;
}

/**
 * Lifetime value and payback.
 *
 * The lifetime is measured from the subscriptions that have ENDED, not
 * from the ones still running — a customer who has been with an ISP for
 * three years and is still there has not churned, and counting them as
    * churned would halve the reported lifetime.
 *
 * Payback is null when the acquisition cost is not tracked, because the
 * honest answer to "how long until we pay back what this cost" is "we do
 * not know what it cost" — not a number derived from zero.
 */
export function lifetimeValue(
  subs: CohortSubscription[],
): LifetimeValue {
  const ended = subs.filter(
    (s) => s.endedAt !== null && !s.isTrial && s.priceMinor > 0n,
  );

  if (ended.length === 0) {
    return {
      ltvMinor: 0n,
      averageLifetimeMonths: 0,
      paybackMonths: null,
      acquisitionTracked: false,
    };
  }

  const lifetimes = ended.map((s) => {
    const months =
      (s.endedAt!.getTime() - s.startedAt.getTime()) / (30 * DAY);
    return Math.max(1, months);
  });

  const averageLifetimeMonths =
    lifetimes.reduce((sum, value) => sum + value, 0) / lifetimes.length;

  // Average monthly revenue, times the average lifetime.
  //
  // The multiplication is done in BigInt and the average lifetime is
  // scaled to hundredths, so the result does not lose the fraction of a
  // month that makes a one-year customer different from a one-year-and-a-
  // half customer.
  const averageMonthlyMinor =
    ended.reduce((sum, s) => sum + s.priceMinor, 0n) /
    BigInt(ended.length);

  const lifetimeHundredths = BigInt(
    Math.round(averageLifetimeMonths * 100),
  );

  const ltvMinor = (averageMonthlyMinor * lifetimeHundredths) / 100n;

  const tracked = subs.filter(
    (s) => (s.acquisitionCostMinor ?? 0n) > 0n,
  );

  if (tracked.length === 0) {
    return {
      ltvMinor,
      averageLifetimeMonths,
      paybackMonths: null,
      acquisitionTracked: false,
    };
  }

  const averageAcquisition = tracked.reduce(
    (sum, s) => sum + (s.acquisitionCostMinor ?? 0n),
    0n,
  ) / BigInt(tracked.length);

  const monthlyRevenue = ltvMinor / BigInt(Math.round(averageLifetimeMonths) || 1);

  const paybackMonths =
    monthlyRevenue === 0n
      ? null
      : Number(
          (averageAcquisition * 100n) / monthlyRevenue,
        ) / 100;

  return {
    ltvMinor,
    averageLifetimeMonths,
    paybackMonths,
    acquisitionTracked: true,
  };
}

// ---------------------------------------------------------------------------
// Cohorts
// ---------------------------------------------------------------------------

/**
 * A cohort row.
 *
 * How a group of subscribers who joined in the same month behaved. This
 * is the chart that shows whether the customers acquired in March are
 * better than the ones acquired in February — which is the question that
 * tells an operator whether their latest marketing worked.
 */
export interface CohortRow {
  cohort: string;
  /** How many joined in that month. */
  size: number;
  /** How many are still active. */
  retained: number;
  /** The retention percentage. */
  retentionPercent: number;
  /** The average revenue they generate now. */
  arpuMinor: bigint;
  /** The average lifetime so far, in months. */
  averageLifetimeMonths: number;
}

/**
 * Build the cohort table.
 */
export function cohortTable(
  subs: CohortSubscription[],
  now: Date = new Date(),
): CohortRow[] {
  const cohorts = new Map<string, CohortSubscription[]>();

  for (const sub of subs) {
    const key = sub.cohort || monthKey(sub.startedAt);
    const list = cohorts.get(key) ?? [];
    list.push(sub);
    cohorts.set(key, list);
  }

  const rows: CohortRow[] = [];

  for (const [cohort, members] of cohorts) {
    const retained = members.filter(isEarning);
    const lifetimeMonths = members.map((s) => {
      const end = s.endedAt ?? now;
      return Math.max(0, (end.getTime() - s.startedAt.getTime()) / (30 * DAY));
    });

    const arpu =
      retained.length === 0
        ? 0n
        : retained.reduce((sum, s) => sum + s.priceMinor, 0n) /
          BigInt(retained.length);

    rows.push({
      cohort,
      size: members.length,
      retained: retained.length,
      retentionPercent:
        members.length === 0
          ? 0
          : (retained.length / members.length) * 100,
      arpuMinor: arpu,
      averageLifetimeMonths:
        lifetimeMonths.length === 0
          ? 0
          : lifetimeMonths.reduce((sum, value) => sum + value, 0) /
            lifetimeMonths.length,
    });
  }

  rows.sort((a, b) => a.cohort.localeCompare(b.cohort));
  return rows;
}

// ---------------------------------------------------------------------------
// Dunning effectiveness
// ---------------------------------------------------------------------------

/**
 * What the platform did about money that was owed.
 */
export interface DunningRecord {
  invoiceId: string | null;
  /** The action: reminder, suspend, escalate, write_off, paid, waived. */
  action: string;
  /** When it happened. */
  sentAt: Date;
  /** The amount the action was about. */
  amountMinor: bigint;
  /** Whether the money was recovered afterwards. */
  recovered: boolean;
}

/**
 * How effective the dunning was.
 *
 * The interesting number is the RECOVERY RATE: of everything that was
 * chased, how much was actually collected.
 *
 * Without this, a dunning campaign looks successful because the platform
 * sent a lot of messages. Sending a lot of messages is not the point —
 * recovering the money is. A campaign that writes off more than it
 * recovers is worse than no campaign, because it also costs the
 * notifications.
 */
export function dunningEffectiveness(
  records: DunningRecord[],
): {
  actions: number;
  recoveredMinor: bigint;
  writtenOffMinor: bigint;
  recoveryRatePercent: number;
  averageDaysToRecover: number | null;
} {
  const actions = records.length;

  const recoveredMinor = records
    .filter((record) => record.recovered)
    .reduce((sum, record) => sum + record.amountMinor, 0n);

  const writtenOffMinor = records
    .filter((record) => record.action === "write_off")
    .reduce((sum, record) => sum + record.amountMinor, 0n);

  const chased = records.filter(
    (record) => record.action !== "write_off" && record.action !== "paid",
  );

  const recoveredFromChased = chased.filter((record) => record.recovered);

  return {
    actions,
    recoveredMinor,
    writtenOffMinor,
    recoveryRatePercent:
      chased.length === 0
        ? 0
        : (recoveredFromChased.length / chased.length) * 100,
    averageDaysToRecover: null,
  };
}

/**
 * Time to collect.
 *
 * How long between the invoice being issued and the money arriving. The
 * number an accountant wants, and the one that tells an operator whether
 * their dunning cadence is right.
 */
export interface CollectionTime {
  /** The median days to pay. */
  medianDays: number;
  /** The average days to pay. */
  averageDays: number;
  /** The slowest decile. */
  p90Days: number;
  /** How many invoices were measured. */
  count: number;
}

/**
 * The time to collect, for a set of paid invoices.
 */
export function timeToCollect(
  invoices: Array<{
    issuedAt: Date;
    paidAt: Date | null;
    totalMinor: bigint;
  }>,
): CollectionTime {
  const days = invoices
    .filter((invoice) => invoice.paidAt !== null)
    .map((invoice) =>
      Math.max(
        0,
        Math.round(
          (invoice.paidAt!.getTime() - invoice.issuedAt.getTime()) / DAY,
        ),
      ),
    )
    .sort((a, b) => a - b);

  if (days.length === 0) {
    return {
      medianDays: 0,
      averageDays: 0,
      p90Days: 0,
      count: 0,
    };
  }

  const median =
    days.length % 2 === 0
      ? (days[days.length / 2 - 1]! + days[days.length / 2]!) / 2
      : days[Math.floor(days.length / 2)]!;

  const p90 = days[Math.min(days.length - 1, Math.floor(days.length * 0.9))]!;

  return {
    medianDays: median,
    averageDays:
      days.reduce((sum, value) => sum + value, 0) / days.length,
    p90Days: p90,
    count: days.length,
  };
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

/**
 * How customers use what they bought.
 *
 * The pricing question: are customers using 10% of what they bought, or
 * 90%? A plan where the average subscriber uses a tenth of their cap is a
 * plan priced for somebody else, and a plan where they use ninety percent
 * is a plan that is going to generate complaints.
 */
export interface UsageDistribution {
  plan: string;
  subscribers: number;
  /** The average percentage of the cap used. */
  averageUsedPercent: number;
  /** The highest percentage used by any subscriber. */
  peakUsedPercent: number;
  /** How many hit their cap. */
  atCap: number;
}

/**
 * Build the usage distribution.
 */
export function usageDistribution(
  rows: Array<{
    planName: string;
    capBytes: bigint;
    usedBytes: bigint;
  }>,
): UsageDistribution[] {
  const byPlan = new Map<string, typeof rows>();

  for (const row of rows) {
    const list = byPlan.get(row.planName) ?? [];
    list.push(row);
    byPlan.set(row.planName, list);
  }

  const out: UsageDistribution[] = [];

  for (const [plan, members] of byPlan) {
    const percentages = members.map((row) => {
      if (row.capBytes <= 0n) return 0;
      return Number((row.usedBytes * 10000n) / row.capBytes) / 100;
    });

    out.push({
      plan,
      subscribers: members.length,
      averageUsedPercent:
        percentages.length === 0
          ? 0
          : percentages.reduce((sum, value) => sum + value, 0) /
            percentages.length,
      peakUsedPercent:
        percentages.length === 0 ? 0 : Math.max(...percentages),
      atCap: percentages.filter((value) => value >= 100).length,
    });
  }

  out.sort((a, b) => b.subscribers - a.subscribers);
  return out;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * A value as a CSV cell.
 *
 * TWO THINGS GO WRONG HERE, AND BOTH ARE BAD.
 *
 * The first is alignment. A package name containing a comma would break
 * the column alignment of every row after it, and the resulting file opens
 * as a broken table in every spreadsheet.
 *
 * The second is worse. A spreadsheet treats a cell beginning with `=`,
 * `+`, `-` or `@` as a FORMULA. Plan names and subscriber names are
 * operator-supplied, so one of them can begin with an equals sign — and
 * the resulting file, opened on the accountant&apos;s machine, runs
 * whatever the formula says.
 *
 * A formula injection in an export is a way to run code on the person
 * who opens the file. So a cell that starts with one of those
 * characters is quoted, which makes the spreadsheet read it as text.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";

  const text =
    typeof value === "bigint"
      ? value.toString()
      : value instanceof Date
        ? value.toISOString()
        : String(value);

  // A leading tab or carriage return is stripped by some parsers as
  // whitespace, and then the cell can start with a formula character
  // without it being visible.
  const trimmed = text.replace(/^[\t\r ]+/, "");

  if (/^[=+\-@]/.test(trimmed)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

/**
 * Build a CSV document.
 *
 * The rows and the headers are separate arguments so the caller can put
 * the headers in the order the reader wants, rather than the order the
 * objects happen to have their keys in.
 */
export function toCsv(
  headers: string[],
  rows: Array<Record<string, unknown>>,
): string {
  const lines: string[] = [];

  lines.push(headers.map(csvCell).join(","));

  for (const row of rows) {
    lines.push(
      headers.map((header) => csvCell(row[header])).join(","),
    );
  }

  return lines.join("\n");
}
