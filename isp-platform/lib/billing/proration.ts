/**
 * Billing periods and proration.
 *
 * A subscription bills on a cycle anchored to the day it started. The cycle
 * must not drift: a customer who joined on the 31st keeps billing on the
 * 31st, and the February period is the short one.
 *
 * Plan changes are proration-free by default. A prorated downgrade is the
 * single biggest source of billing disputes, and dispute handling costs more
 * than the accuracy is worth — so the default is to schedule the change for
 * the end of the current period, and only prorate when an operator asks.
 *
 * The arithmetic is pure and integer-only. Money is BigInt minor units;
 * floating point never touches it.
 */

export type BillingUnit = "day" | "week" | "month" | "year";

export interface Period {
  start: Date;
  end: Date;
}

/** Midnight UTC on the given day. */
function midnight(d: Date): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

/**
 * Add whole units to a date.
 *
 * Month and year arithmetic clamps the day to the last day of the target
 * month: 31 January plus one month is 28 February, never 3 March.
 */
export function addUnit(date: Date, unit: BillingUnit, count: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const d = date.getUTCDate();

  switch (unit) {
    case "day":
      return new Date(Date.UTC(y, m, d + count));
    case "week":
      return new Date(Date.UTC(y, m, d + 7 * count));
    case "month": {
      const target = new Date(Date.UTC(y, m + count, 1));
      const lastDay = new Date(
        Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
      ).getUTCDate();
      target.setUTCDate(Math.min(d, lastDay));
      return target;
    }
    case "year": {
      const target = new Date(Date.UTC(y + count, m, 1));
      const lastDay = new Date(
        Date.UTC(y + count, m + 1, 0),
      ).getUTCDate();
      target.setUTCDate(Math.min(d, lastDay));
      return target;
    }
  }
}

/**
 * How many whole units fit between the anchor and now.
 *
 * Found by walking the cycle rather than by date arithmetic, because the
 * clamping above makes a month a variable number of days. The walk is
 * bounded: a hundred years of months is far past any real cycle.
 */
function completedUnits(anchor: Date, now: Date, unit: BillingUnit): number {
  let n = 0;
  while (n < 1200) {
    const next = addUnit(anchor, unit, n + 1);
    if (next.getTime() > now.getTime()) break;
    n++;
  }
  return n;
}

/**
 * The billing period that contains `now`, on the anchor's cycle.
 *
 * The anchor is the day the subscription started. Passing the current date
 * as the anchor gives the period a new subscription lands in.
 */
export function advancePeriod(
  anchor: Date,
  unit: BillingUnit = "month",
  now: Date = new Date(),
): Period {
  const base = midnight(anchor);
  const reference = midnight(now);
  const elapsed = completedUnits(base, reference, unit);

  return {
    start: addUnit(base, unit, elapsed),
    end: addUnit(base, unit, elapsed + 1),
  };
}

/** The next period after the one that contains `now`. */
export function nextPeriod(
  anchor: Date,
  unit: BillingUnit = "month",
  now: Date = new Date(),
): Period {
  const base = midnight(anchor);
  const elapsed = completedUnits(base, midnight(now), unit);
  return {
    start: addUnit(base, unit, elapsed + 1),
    end: addUnit(base, unit, elapsed + 2),
  };
}

export interface ProrationInput {
  currentPriceMinor: bigint;
  newPriceMinor: bigint;
  periodStart: Date;
  periodEnd: Date;
  changeDate: Date;
}

export interface Proration {
  /** Unused portion of the old plan, credited back. */
  creditMinor: bigint;
  /** Charge for the remaining portion of the new plan. */
  chargeMinor: bigint;
  /** charge - credit. Positive is owed, negative is a credit. */
  netMinor: bigint;
  remainingMs: number;
  periodMs: number;
  /** 0..1, the fraction of the period still ahead. */
  remainingRatio: number;
}

/** Integer proration with half-up rounding. */
function prorate(amount: bigint, num: number, den: number): bigint {
  if (den <= 0 || num <= 0) return 0n;
  if (amount === 0n) return 0n;
  const n = BigInt(num);
  const d = BigInt(den);
  const half = d / 2n;
  const sign = amount < 0n ? -1n : 1n;
  return sign * ((amount * n + half) / d);
}

/**
 * Credit the unused old plan and charge for the remaining new plan.
 *
 * Only the part of the period that has not been used yet is adjusted. A
 * change made on the last day of the period therefore costs almost nothing,
 * which is what a customer expects.
 */
export function calculateProration(input: ProrationInput): Proration {
  const periodMs = input.periodEnd.getTime() - input.periodStart.getTime();
  const rawRemaining = input.periodEnd.getTime() - input.changeDate.getTime();
  const remainingMs = Math.max(0, Math.min(rawRemaining, periodMs));

  const creditMinor = prorate(input.currentPriceMinor, remainingMs, periodMs);
  const chargeMinor = prorate(input.newPriceMinor, remainingMs, periodMs);

  return {
    creditMinor,
    chargeMinor,
    netMinor: chargeMinor - creditMinor,
    remainingMs,
    periodMs,
    remainingRatio: periodMs > 0 ? remainingMs / periodMs : 0,
  };
}

export type PlanChangeStrategy = "immediate" | "period_end";

export interface PlanChangeInput {
  currentPriceMinor: bigint;
  newPriceMinor: bigint;
  periodStart: Date;
  periodEnd: Date;
  changeDate: Date;
  strategy: PlanChangeStrategy;
}

export interface PlanChange {
  strategy: PlanChangeStrategy;
  /** When the new plan actually takes effect. */
  effectiveAt: Date;
  /** null for a period_end change — nothing is adjusted on the ledger yet. */
  proration: Proration | null;
  newPeriod: Period | null;
}

/**
 * Apply a plan change.
 *
 * "period_end" schedules the change and writes nothing to the ledger now.
 * "immediate" computes the proration and posts the difference, so a positive
 * net is invoiced straight away and a negative net becomes a credit.
 */
export function applyPlanChange(input: PlanChangeInput): PlanChange {
  if (input.strategy === "period_end") {
    return {
      strategy: "period_end",
      effectiveAt: input.periodEnd,
      proration: null,
      newPeriod: null,
    };
  }

  return {
    strategy: "immediate",
    effectiveAt: input.changeDate,
    proration: calculateProration({
      currentPriceMinor: input.currentPriceMinor,
      newPriceMinor: input.newPriceMinor,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      changeDate: input.changeDate,
    }),
    newPeriod: { start: input.periodStart, end: input.periodEnd },
  };
}

/**
 * Format minor units for display.
 *
 * Minor units are cents. Kept separate from the analytics formatter because
 * this one is for invoice lines, where the exact two decimals matter.
 */
export function formatMinor(minor: bigint, currency = "KES"): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const major = abs / 100n;
  const cents = (abs % 100n).toString().padStart(2, "0");

  const grouped = major.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${currency} ${grouped}.${cents}`;
}
