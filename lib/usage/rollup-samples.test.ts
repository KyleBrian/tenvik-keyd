import assert from "node:assert/strict";
import test from "node:test";

import {
  accountingObservationAt,
  normaliseAccountingRow,
  planCounterSampleRollups,
  previousUsagePeriod,
} from "./rollup";
import type { CounterSample } from "./counter-samples";

const periodStart = new Date("2026-01-01T00:00:00Z");
const periodEnd = new Date("2026-02-01T00:00:00Z");

function sample(
  sourceKey: string,
  sampledAt: string,
  inputOctets: bigint,
  outputOctets: bigint,
  isBaseline = false,
  source?: "radius" | "routeros",
): CounterSample {
  return {
    source,
    username: "acct-1001",
    sourceKey,
    sessionKey: sourceKey,
    sessionStartedAt: new Date("2026-01-02T00:00:00Z"),
    sampledAt: new Date(sampledAt),
    inputOctets,
    outputOctets,
    sessionSeconds: 0n,
    isBaseline,
  };
}

const windows = [{
  subscriptionId: "subscription-1",
  username: "acct-1001",
  periods: [{ periodStart, periodEnd }],
}];


test("mixed-authority rollups only consume the selected source for each subscriber", () => {
  const plan = planCounterSampleRollups(
    [
      sample("router-session", "2026-01-02T00:00:00Z", 0n, 0n, true, "routeros"),
      sample("router-session", "2026-01-03T00:00:00Z", 900n, 1200n, false, "routeros"),
      sample("radius-session", "2026-01-02T00:00:00Z", 0n, 0n, true, "radius"),
      sample("radius-session", "2026-01-03T00:00:00Z", 100n, 200n, false, "radius"),
    ],
    [{ ...windows[0]!, accountingSource: "radius" }],
  );

  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]!.inputOctets, 100n);
  assert.equal(plan.writes[0]!.outputOctets, 200n);
  assert.equal(plan.writes[0]!.sessions, 1);
});


test("local RouterOS subscribers ignore FreeRADIUS samples when sources are mixed", () => {
  const plan = planCounterSampleRollups(
    [
      sample("router-session", "2026-01-02T00:00:00Z", 0n, 0n, true, "routeros"),
      sample("router-session", "2026-01-03T00:00:00Z", 900n, 1200n, false, "routeros"),
      sample("radius-session", "2026-01-02T00:00:00Z", 0n, 0n, true, "radius"),
      sample("radius-session", "2026-01-03T00:00:00Z", 100n, 200n, false, "radius"),
    ],
    [{ ...windows[0]!, accountingSource: "routeros" }],
  );

  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]!.inputOctets, 900n);
  assert.equal(plan.writes[0]!.outputOctets, 1200n);
  assert.equal(plan.writes[0]!.sessions, 1);
});

test("sample rollups calculate deltas rather than summing cumulative readings", () => {
  const plan = planCounterSampleRollups(
    [
      sample("router-a:session-a", "2026-01-02T00:00:00Z", 0n, 0n, true),
      sample("router-a:session-a", "2026-01-03T00:00:00Z", 100n, 200n),
      sample("router-a:session-a", "2026-01-04T00:00:00Z", 175n, 260n),
    ],
    windows,
  );

  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]!.inputOctets, 175n);
  assert.equal(plan.writes[0]!.outputOctets, 260n);
  assert.equal(plan.writes[0]!.sessions, 1);
  assert.equal(plan.writes[0]!.estimated, false);
});

test("simultaneous sessions for one username are rolled up independently", () => {
  const plan = planCounterSampleRollups(
    [
      sample("router-a:session-a", "2026-01-02T00:00:00Z", 0n, 0n, true),
      sample("router-a:session-a", "2026-01-03T00:00:00Z", 100n, 100n),
      sample("router-b:session-b", "2026-01-02T00:00:00Z", 0n, 0n, true),
      sample("router-b:session-b", "2026-01-03T00:00:00Z", 300n, 500n),
    ],
    windows,
  );

  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]!.inputOctets, 400n);
  assert.equal(plan.writes[0]!.outputOctets, 600n);
  assert.equal(plan.writes[0]!.sessions, 2);
});

test("a boundary-crossing session is split into separate billing periods", () => {
  const nextPeriodStart = periodEnd;
  const nextPeriodEnd = new Date("2026-03-01T00:00:00Z");
  const plan = planCounterSampleRollups(
    [
      sample("router-a:session-a", "2026-01-31T12:00:00Z", 0n, 0n, true),
      sample("router-a:session-a", "2026-02-01T12:00:00Z", 1000n, 2000n),
    ],
    [{
      subscriptionId: "subscription-1",
      username: "acct-1001",
      periods: [
        { periodStart, periodEnd },
        { periodStart: nextPeriodStart, periodEnd: nextPeriodEnd },
      ],
    }],
  );

  assert.equal(plan.writes.length, 2);
  assert.equal(plan.writes[0]!.inputOctets + plan.writes[1]!.inputOctets, 1000n);
  assert.equal(plan.writes[0]!.outputOctets + plan.writes[1]!.outputOctets, 2000n);
  assert.equal(plan.writes[0]!.estimated, true);
  assert.equal(plan.writes[1]!.estimated, true);
});


test("a RouterOS session ending between polls marks its billing period incomplete", () => {
  const plan = planCounterSampleRollups(
    [
      sample("router-a:session-ended", "2026-01-02T00:00:00Z", 0n, 0n, true, "routeros"),
      {
        ...sample("router-a:session-ended", "2026-01-03T00:00:00Z", 100n, 200n, false, "routeros"),
        isIncomplete: true,
        sessionEndedAt: new Date("2026-01-03T00:15:00Z"),
      },
    ],
    [{ ...windows[0]!, accountingSource: "routeros" }],
  );

  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]!.inputOctets, 100n);
  assert.equal(plan.writes[0]!.outputOctets, 200n);
  assert.equal(plan.writes[0]!.estimated, true);
  assert.equal(plan.writes[0]!.incomplete, true);
});

test("an unobserved terminal interval crossing a billing boundary marks both periods incomplete", () => {
  const plan = planCounterSampleRollups(
    [
      sample("router-a:session-boundary", "2026-01-31T23:00:00Z", 0n, 0n, true, "routeros"),
      {
        ...sample("router-a:session-boundary", "2026-01-31T23:30:00Z", 100n, 200n, false, "routeros"),
        isIncomplete: true,
        sessionEndedAt: new Date("2026-02-01T00:30:00Z"),
      },
    ],
    [{
      ...windows[0]!,
      accountingSource: "routeros",
      periods: [
        { periodStart, periodEnd },
        { periodStart: periodEnd, periodEnd: new Date("2026-03-01T00:00:00Z") },
      ],
    }],
  );

  assert.equal(plan.writes.length, 2);
  assert.ok(plan.writes.every((write) => write.incomplete));
  assert.ok(plan.writes.every((write) => write.estimated));
});

test("poll-time RADIUS observations without a reliable update timestamp stay estimated", () => {
  const plan = planCounterSampleRollups(
    [
      {
        ...sample("radius:session-a", "2026-01-02T00:00:00Z", 0n, 0n, true),
        isFreshnessSample: false,
      },
      {
        ...sample("radius:session-a", "2026-01-03T00:00:00Z", 500n, 900n),
        isFreshnessSample: false,
      },
    ],
    windows,
  );

  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]!.inputOctets, 500n);
  assert.equal(plan.writes[0]!.outputOctets, 900n);
  assert.equal(plan.writes[0]!.estimated, true);
});

test("an authoritative interim observation remains eligible for accurate rollup", () => {
  const plan = planCounterSampleRollups(
    [
      {
        ...sample("radius:session-fresh", "2026-01-02T00:00:00Z", 0n, 0n, true),
        isFreshnessSample: false,
      },
      {
        ...sample("radius:session-fresh", "2026-01-03T00:00:00Z", 500n, 900n),
        isFreshnessSample: true,
      },
    ],
    windows,
  );

  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]!.estimated, false);
});

test("RADIUS gigawords are reconstructed into full 64-bit octet counters", () => {
  const row = normaliseAccountingRow({
    acctsessionid: "session-64",
    username: "acct-1001",
    nasipaddress: "192.0.2.1",
    starttime: new Date("2026-01-02T00:00:00Z"),
    stoptime: null,
    acctupdatetime: new Date("2026-01-02T00:01:00Z"),
    acctinputoctets: 25,
    acctoutputoctets: 75,
    acctinputgigawords: 2,
    acctoutputgigawords: 1,
    acctsessiontime: 60,
    acctterminatecause: null,
  });

  assert.equal(row?.acctinputoctets, (2n << 32n) + 25n);
  assert.equal(row?.acctoutputoctets, (1n << 32n) + 75n);
  assert.equal(row?.acctupdatetime?.toISOString(), "2026-01-02T00:01:00.000Z");
});


test("RADIUS counter freshness uses the actual interim or stop timestamp, never poll time", () => {
  const startedAt = new Date("2026-01-02T00:00:00Z");
  const sampledAt = new Date("2026-01-02T00:20:00Z");
  const interimAt = new Date("2026-01-02T00:15:00Z");
  const stoppedAt = new Date("2026-01-02T00:18:00Z");

  assert.equal(
    accountingObservationAt(
      { starttime: startedAt, stoptime: null, acctupdatetime: interimAt },
      sampledAt,
    ),
    interimAt,
  );
  assert.equal(
    accountingObservationAt(
      { starttime: startedAt, stoptime: stoppedAt, acctupdatetime: interimAt },
      sampledAt,
    ),
    stoppedAt,
  );
  assert.equal(
    accountingObservationAt(
      { starttime: startedAt, stoptime: null, acctupdatetime: null },
      sampledAt,
    ),
    null,
  );
});

test("the first monthly billing period has no preceding usage window", () => {
  const anchor = new Date("2026-12-03T08:00:00.000Z");
  const previous = previousUsagePeriod({
    cycleAnchor: anchor,
    currentPeriodStart: anchor,
    accessType: "pppoe",
    validityDays: 30,
  });
  assert.equal(previous, null);
});

test("a later monthly period receives exactly the preceding anchored window", () => {
  const anchor = new Date("2026-01-31T00:00:00.000Z");
  const previous = previousUsagePeriod({
    cycleAnchor: anchor,
    currentPeriodStart: new Date("2026-02-28T00:00:00.000Z"),
    accessType: "pppoe",
    validityDays: 30,
  });
  assert.deepEqual(previous, {
    periodStart: anchor,
    periodEnd: new Date("2026-02-28T00:00:00.000Z"),
  });
});
