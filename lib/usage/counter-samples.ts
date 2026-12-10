/**
 * Counter-sample accounting primitives.
 *
 * RouterOS and FreeRADIUS expose cumulative octet counters. A cumulative
 * reading is not itself usage for the polling interval: only the difference
 * between consecutive readings is. When that interval crosses a billing
 * boundary, the observed delta can be apportioned by elapsed time, but that
 * allocation is an estimate because neither source tells us the exact byte
 * timestamp inside the interval.
 */

export interface CounterSample {
  /** Where this cumulative observation came from. */
  source?: "radius" | "routeros";
  username: string;
  sourceKey: string;
  sessionKey: string;
  sessionStartedAt: Date;
  sampledAt: Date;
  inputOctets: bigint;
  outputOctets: bigint;
  sessionSeconds: bigint;
  /** True for the synthetic zero-counter observation at session start. */
  isBaseline?: boolean;
  /** True only when sampledAt is the source's actual counter-update time. */
  isFreshnessSample?: boolean;
  /** The session ended without a final counter observation. */
  isIncomplete?: boolean;
  /** Actual end time, used to flag periods with an unobserved terminal interval. */
  sessionEndedAt?: Date | null;
}

export interface CounterUsagePeriod {
  periodStart: Date;
  periodEnd: Date;
}

export interface CounterPeriodDelta extends CounterUsagePeriod {
  username: string;
  sessionKey: string;
  inputOctets: bigint;
  outputOctets: bigint;
  sessionSeconds: bigint;
  estimated: boolean;
  counterReset: boolean;
  incomplete: boolean;
}

interface Delta {
  inputOctets: bigint;
  outputOctets: bigint;
  sessionSeconds: bigint;
  counterReset: boolean;
}

/**
 * Return the increase between two cumulative readings.
 *
 * A decreasing counter is a reset, not a negative usage event. We retain the
 * new counter as the post-reset observed amount and mark the interval so the
 * caller can surface its uncertainty instead of silently treating it as
 * precise.
 */
export function counterDelta(
  previous: Pick<CounterSample, "inputOctets" | "outputOctets" | "sessionSeconds">,
  current: Pick<CounterSample, "inputOctets" | "outputOctets" | "sessionSeconds">,
): Delta {
  const reset =
    current.inputOctets < previous.inputOctets ||
    current.outputOctets < previous.outputOctets ||
    current.sessionSeconds < previous.sessionSeconds;

  return {
    inputOctets:
      current.inputOctets >= previous.inputOctets
        ? current.inputOctets - previous.inputOctets
        : current.inputOctets,
    outputOctets:
      current.outputOctets >= previous.outputOctets
        ? current.outputOctets - previous.outputOctets
        : current.outputOctets,
    sessionSeconds:
      current.sessionSeconds >= previous.sessionSeconds
        ? current.sessionSeconds - previous.sessionSeconds
        : current.sessionSeconds,
    counterReset: reset,
  };
}

/**
 * Allocate an integer counter delta over the covered portions of an interval.
 *
 * First calculate the amount attributable to covered time. Then distribute
 * that amount across the covered windows and put integer division remainder
 * into the final window. This conserves all bytes when coverage is complete,
 * and conserves the covered share when gaps exist without assigning traffic
 * to the gaps.
 */
function allocateInteger(
  amount: bigint,
  overlaps: Array<{ period: CounterUsagePeriod; milliseconds: number }>,
  totalMilliseconds: number,
  coveredMilliseconds: number,
): bigint[] {
  if (overlaps.length === 0) return [];
  if (totalMilliseconds <= 0 || coveredMilliseconds <= 0) {
    return overlaps.map(() => 0n);
  }

  const total = BigInt(Math.floor(totalMilliseconds));
  const covered = BigInt(Math.floor(coveredMilliseconds));
  const coveredAmount = (amount * covered) / total;
  let allocated = 0n;

  return overlaps.map((overlap, index) => {
    if (index === overlaps.length - 1) return coveredAmount - allocated;
    const part =
      (coveredAmount * BigInt(Math.max(0, Math.floor(overlap.milliseconds)))) /
      covered;
    allocated += part;
    return part;
  });
}

/**
 * Convert two cumulative samples into billing-period deltas.
 *
 * Intervals are half-open [previous.sampledAt, current.sampledAt). A delta
 * wholly contained by one billing period is directly observed for that
 * interval. If it crosses a period boundary, bytes and seconds are
 * apportioned by elapsed time and explicitly marked estimated.
 */
export function allocateCounterInterval(
  previous: CounterSample,
  current: CounterSample,
  periods: readonly CounterUsagePeriod[],
): CounterPeriodDelta[] {
  if (
    previous.username !== current.username ||
    previous.sourceKey !== current.sourceKey ||
    previous.sessionKey !== current.sessionKey ||
    current.sampledAt.getTime() <= previous.sampledAt.getTime()
  ) return [];

  const from = previous.sampledAt.getTime();
  const to = current.sampledAt.getTime();
  const duration = to - from;
  const overlaps = periods
    .map((period) => ({
      period,
      milliseconds: Math.max(
        0,
        Math.min(to, period.periodEnd.getTime()) -
          Math.max(from, period.periodStart.getTime()),
      ),
    }))
    .filter((item) => item.milliseconds > 0)
    .sort((a, b) => a.period.periodStart.getTime() - b.period.periodStart.getTime());

  if (overlaps.length === 0) return [];

  const delta = counterDelta(previous, current);
  const coveredDuration = overlaps.reduce((sum, item) => sum + item.milliseconds, 0);
  const input = allocateInteger(delta.inputOctets, overlaps, duration, coveredDuration);
  const output = allocateInteger(delta.outputOctets, overlaps, duration, coveredDuration);
  const seconds = allocateInteger(delta.sessionSeconds, overlaps, duration, coveredDuration);
  const estimated =
    overlaps.length > 1 ||
    coveredDuration < duration ||
    delta.counterReset ||
    previous.isIncomplete === true ||
    (previous.isBaseline !== true && previous.isFreshnessSample === false) ||
    (current.isBaseline !== true && current.isFreshnessSample === false);

  return overlaps.map((overlap, index) => ({
    username: current.username,
    sessionKey: current.sessionKey,
    periodStart: overlap.period.periodStart,
    periodEnd: overlap.period.periodEnd,
    inputOctets: input[index] ?? 0n,
    outputOctets: output[index] ?? 0n,
    sessionSeconds: seconds[index] ?? 0n,
    estimated,
    counterReset: delta.counterReset,
    incomplete: previous.isIncomplete === true,
  }));
}

/**
 * Build billing-period deltas from an ordered history of samples.
 * Duplicate/out-of-order timestamps are ignored rather than double counted.
 */
export function allocateCounterHistory(
  samples: readonly CounterSample[],
  periods: readonly CounterUsagePeriod[],
): CounterPeriodDelta[] {
  const ordered = [...samples].sort(
    (a, b) => a.sampledAt.getTime() - b.sampledAt.getTime(),
  );
  const result: CounterPeriodDelta[] = [];
  for (let index = 1; index < ordered.length; index++) {
    result.push(
      ...allocateCounterInterval(ordered[index - 1]!, ordered[index]!, periods),
    );
  }
  return result;
}
