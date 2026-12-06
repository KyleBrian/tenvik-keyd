import assert from "node:assert/strict";
import test from "node:test";

import {
  allocateCounterHistory,
  allocateCounterInterval,
  counterDelta,
  type CounterSample,
} from "./counter-samples";

const jan = new Date("2026-01-01T00:00:00.000Z");
const feb = new Date("2026-02-01T00:00:00.000Z");
const mar = new Date("2026-03-01T00:00:00.000Z");

function sample(
  sampledAt: Date,
  inputOctets: bigint,
  outputOctets: bigint,
  sessionSeconds: bigint,
): CounterSample {
  return {
    username: "subscriber-1",
    sourceKey: "router:session-1",
    sessionKey: "session-1",
    sessionStartedAt: jan,
    sampledAt,
    inputOctets,
    outputOctets,
    sessionSeconds,
  };
}

test("counterDelta calculates cumulative counter increases using bigint", () => {
  assert.deepEqual(
    counterDelta(
      { inputOctets: 100n, outputOctets: 200n, sessionSeconds: 10n },
      { inputOctets: 150n, outputOctets: 275n, sessionSeconds: 20n },
    ),
    {
      inputOctets: 50n,
      outputOctets: 75n,
      sessionSeconds: 10n,
      counterReset: false,
    },
  );
});

test("counter reset never creates negative usage and is flagged", () => {
  assert.deepEqual(
    counterDelta(
      { inputOctets: 1000n, outputOctets: 500n, sessionSeconds: 100n },
      { inputOctets: 25n, outputOctets: 600n, sessionSeconds: 110n },
    ),
    {
      inputOctets: 25n,
      outputOctets: 100n,
      sessionSeconds: 10n,
      counterReset: true,
    },
  );
});

test("a terminal incomplete flag does not taint the fully observed interval before it", () => {
  const previous = sample(jan, 0n, 0n, 0n);
  const current = {
    ...sample(new Date("2026-01-02T00:00:00Z"), 100n, 200n, 30n),
    isIncomplete: true,
    sessionEndedAt: new Date("2026-01-02T00:10:00Z"),
  };
  const result = allocateCounterInterval(
    previous,
    current,
    [{ periodStart: jan, periodEnd: feb }],
  );

  assert.equal(result.length, 1);
  assert.equal(result[0]!.estimated, false);
  assert.equal(result[0]!.incomplete, false);
});

test("an incomplete previous sample marks any later interval as incomplete", () => {
  const previous = {
    ...sample(jan, 100n, 200n, 30n),
    isIncomplete: true,
  };
  const current = sample(new Date("2026-01-03T00:00:00Z"), 150n, 250n, 40n);
  const result = allocateCounterInterval(
    previous,
    current,
    [{ periodStart: jan, periodEnd: feb }],
  );

  assert.equal(result.length, 1);
  assert.equal(result[0]!.estimated, true);
  assert.equal(result[0]!.incomplete, true);
});

test("interval wholly inside a billing period is allocated without estimation", () => {
  const result = allocateCounterInterval(
    sample(new Date("2026-01-10T00:00:00Z"), 100n, 200n, 10n),
    sample(new Date("2026-01-11T00:00:00Z"), 300n, 500n, 30n),
    [{ periodStart: jan, periodEnd: feb }],
  );

  assert.equal(result.length, 1);
  assert.equal(result[0]!.inputOctets, 200n);
  assert.equal(result[0]!.outputOctets, 300n);
  assert.equal(result[0]!.sessionSeconds, 20n);
  assert.equal(result[0]!.estimated, false);
});

test("interval crossing a billing boundary conserves all observed counters", () => {
  const result = allocateCounterInterval(
    sample(new Date("2026-01-31T12:00:00Z"), 0n, 0n, 0n),
    sample(new Date("2026-02-01T12:00:00Z"), 1001n, 2001n, 101n),
    [
      { periodStart: jan, periodEnd: feb },
      { periodStart: feb, periodEnd: mar },
    ],
  );

  assert.equal(result.length, 2);
  assert.equal(result[0]!.inputOctets + result[1]!.inputOctets, 1001n);
  assert.equal(result[0]!.outputOctets + result[1]!.outputOctets, 2001n);
  assert.equal(result[0]!.sessionSeconds + result[1]!.sessionSeconds, 101n);
  assert.equal(result[0]!.estimated, true);
  assert.equal(result[1]!.estimated, true);
});

test("a synthetic session-start baseline is exact when wholly inside one period", () => {
  const baseline = {
    ...sample(jan, 0n, 0n, 0n),
    isBaseline: true,
  };
  const observed = sample(new Date("2026-01-02T00:00:00Z"), 100n, 200n, 30n);
  const result = allocateCounterInterval(
    baseline,
    observed,
    [{ periodStart: jan, periodEnd: feb }],
  );

  assert.equal(result[0]!.inputOctets, 100n);
  assert.equal(result[0]!.estimated, false);
});

test("interval time outside supplied billing periods is not assigned to them", () => {
  const result = allocateCounterInterval(
    sample(new Date("2025-12-31T12:00:00Z"), 0n, 0n, 0n),
    sample(new Date("2026-01-01T12:00:00Z"), 100n, 200n, 40n),
    [{ periodStart: jan, periodEnd: feb }],
  );

  assert.equal(result.length, 1);
  assert.equal(result[0]!.inputOctets, 50n);
  assert.equal(result[0]!.outputOctets, 100n);
  assert.equal(result[0]!.sessionSeconds, 20n);
  assert.equal(result[0]!.estimated, true);
});

test("history is ordered before deltas are calculated", () => {
  const result = allocateCounterHistory(
    [
      sample(new Date("2026-01-12T00:00:00Z"), 300n, 300n, 30n),
      sample(new Date("2026-01-10T00:00:00Z"), 100n, 100n, 10n),
      sample(new Date("2026-01-11T00:00:00Z"), 200n, 200n, 20n),
    ],
    [{ periodStart: jan, periodEnd: feb }],
  );

  assert.equal(result.length, 2);
  assert.equal(result.reduce((sum, row) => sum + row.inputOctets, 0n), 200n);
});

test("samples from different sessions and non-increasing timestamps are ignored", () => {
  const previous = sample(new Date("2026-01-10T00:00:00Z"), 100n, 100n, 10n);
  const otherSession = { ...sample(new Date("2026-01-11T00:00:00Z"), 200n, 200n, 20n), sourceKey: "router:session-2", sessionKey: "session-2" };
  const sameTime = sample(new Date("2026-01-10T00:00:00Z"), 200n, 200n, 20n);

  assert.deepEqual(
    allocateCounterInterval(previous, otherSession, [{ periodStart: jan, periodEnd: feb }]),
    [],
  );
  assert.deepEqual(
    allocateCounterInterval(previous, sameTime, [{ periodStart: jan, periodEnd: feb }]),
    [],
  );
});
test("daily buckets split a multi-day observation interval and conserve integer counters", () => {
  const result = allocateCounterInterval(
    sample(new Date("2026-01-31T23:30:00Z"), 0n, 0n, 0n),
    sample(new Date("2026-02-01T00:30:00Z"), 1001n, 2001n, 61n),
    [
      { periodStart: jan, periodEnd: feb },
      { periodStart: feb, periodEnd: mar },
    ],
  );

  assert.equal(result.length, 2);
  assert.equal(result[0]!.inputOctets, 500n);
  assert.equal(result[1]!.inputOctets, 501n);
  assert.equal(result[0]!.outputOctets + result[1]!.outputOctets, 2001n);
  assert.equal(result[0]!.sessionSeconds + result[1]!.sessionSeconds, 61n);
  assert.ok(result.every((row) => row.estimated));
});

test("a session that began before the chart window contributes only its in-window interval share", () => {
  const result = allocateCounterInterval(
    sample(new Date("2026-01-31T23:30:00Z"), 0n, 0n, 0n),
    sample(new Date("2026-02-01T00:30:00Z"), 1000n, 2000n, 60n),
    [{ periodStart: feb, periodEnd: mar }],
  );

  assert.equal(result.length, 1);
  assert.equal(result[0]!.inputOctets, 500n);
  assert.equal(result[0]!.outputOctets, 1000n);
  assert.equal(result[0]!.sessionSeconds, 30n);
  assert.equal(result[0]!.estimated, true);
});

test("partial window coverage preserves the integer share of covered traffic", () => {
  const result = allocateCounterInterval(
    sample(new Date("2026-01-01T00:00:00.000Z"), 0n, 0n, 0n),
    sample(new Date("2026-01-01T00:00:00.003Z"), 2n, 5n, 2n),
    [{ periodStart: new Date("2026-01-01T00:00:00.001Z"), periodEnd: new Date("2026-01-01T00:00:00.003Z") }],
  );

  assert.equal(result.length, 1);
  // Two thirds of the interval is covered. Integer allocation must retain
  // the covered share instead of independently flooring it to zero.
  assert.equal(result[0]!.inputOctets, 1n);
  assert.equal(result[0]!.outputOctets, 3n);
  assert.equal(result[0]!.sessionSeconds, 1n);
  assert.equal(result[0]!.estimated, true);
});

test("partial coverage distributes its remainder across multiple covered windows", () => {
  const result = allocateCounterInterval(
    sample(new Date("2026-01-01T00:00:00.000Z"), 0n, 0n, 0n),
    sample(new Date("2026-01-01T00:00:00.005Z"), 7n, 11n, 7n),
    [
      { periodStart: new Date("2026-01-01T00:00:00.001Z"), periodEnd: new Date("2026-01-01T00:00:00.002Z") },
      { periodStart: new Date("2026-01-01T00:00:00.003Z"), periodEnd: new Date("2026-01-01T00:00:00.005Z") },
    ],
  );

  // Three of five milliseconds are covered; the gap receives no traffic.
  assert.equal(result.reduce((sum, row) => sum + row.inputOctets, 0n), 4n);
  assert.equal(result.reduce((sum, row) => sum + row.outputOctets, 0n), 6n);
  assert.equal(result.reduce((sum, row) => sum + row.sessionSeconds, 0n), 4n);
  assert.ok(result.every((row) => row.estimated));
});
