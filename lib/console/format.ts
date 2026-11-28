/**
 * The wording the console uses for a period that is running out.
 *
 * The old console wrote "7d" in amber next to a date and nothing else, so
 * the reader had to work out whether the seven days were behind them or
 * ahead of them. "in 2d" and "overdue 2d" say which.
 *
 * Pure on purpose: this is the kind of rule that is easy to get wrong in
 * three different pages, so it lives in one place and it is tested.
 */

export type ExpiryTone = "neutral" | "warn" | "bad";

/** Days in the window where a period is close enough to warn about. */
const WARNING_DAYS = 7;

const DAY_MS = 86_400_000;

/**
 * The start of a date's UTC day, in milliseconds.
 *
 * The comparison has to be between CALENDAR days, not between instants.
 * A period that ends at 18:00 today has six hours left, and rounding that
 * up to "1 day" says the period ends tomorrow — which is a different
 * statement, and the one an operator would act on.
 */
function startOfUtcDay(date: Date): number {
  return Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
}

export function formatDayCount(days: number): string {
  if (days === 0) return "today";
  return `${Math.abs(Math.round(days))}d`;
}

/**
 * The label and tone for a period end.
 *
 * `now` is a parameter so the rule can be tested against a fixed clock
 * instead of whatever time the test happens to run.
 */
export function formatExpiry(
  periodEnd: Date,
  now: Date = new Date(),
): { label: string; tone: ExpiryTone } {
  const days = Math.round(
    (startOfUtcDay(periodEnd) - startOfUtcDay(now)) / DAY_MS,
  );

  if (days < 0) return { label: `overdue ${Math.abs(days)}d`, tone: "bad" };
  if (days === 0) return { label: "ends today", tone: "warn" };
  if (days <= WARNING_DAYS) return { label: `in ${days}d`, tone: "warn" };

  return { label: periodEnd.toISOString().slice(0, 10), tone: "neutral" };
}
