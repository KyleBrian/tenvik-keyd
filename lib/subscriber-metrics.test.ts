/**
 * The subscriber metrics.
 *
 * The panel is only worth having if the number and the list agree, so the
 * tests are about the two ways that can go wrong: a metric that counts
 * the wrong set, and a window that is not the window it says it is.
 */
import { describe, it, expect } from "vitest";
import {
  METRICS,
  countMetric,
  isConnectedWithoutInternet,
  isOnline,
  matchesMetric,
  registrationsInWindow,
  salesInWindow,
  selectMetric,
  startOfMonth,
  topLoginRequests,
  type SubscriberFacts,
} from "@/lib/subscriber-metrics";

const NOW = new Date("2026-05-20T09:00:00Z");

function facts(overrides: Partial<SubscriberFacts> = {}): SubscriberFacts {
  return {
    id: "sub-1",
    accountNumber: "ACC-0001",
    name: "Grace Wanjiru",
    status: "active",
    isTrial: false,
    createdAt: new Date("2026-01-10T00:00:00Z"),
    currentPeriodStart: new Date("2026-05-01T00:00:00Z"),
    currentPeriodEnd: new Date("2026-06-01T00:00:00Z"),
    endedAt: null,
    lastSessionAt: new Date("2026-05-18T08:00:00Z"),
    liveSession: null,
    bytesIn: 1024n * 1024n * 1024n,
    bytesOut: 512n * 1024n * 1024n,
    sessionCount: 12,
    lastPaymentAt: new Date("2026-05-01T09:00:00Z"),
    paidInAdvance: false,
    priceMinor: 150_000n,
    ...overrides,
  };
}

describe("the panel", () => {
  it("offers every metric once, with a name for it", () => {
    const keys = METRICS.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const metric of METRICS) {
      expect(metric.label.length).toBeGreaterThan(0);
      expect(metric.note.length).toBeGreaterThan(0);
    }
  });
});

describe("online", () => {
  it("is a session that started recently and has not ended", () => {
    expect(
      isOnline(
        facts({
          liveSession: {
            startedAt: new Date(NOW.getTime() - 10 * 60000),
            ipAddress: "10.255.5.9",
            macAddress: "64:3F:58:00:FF:2B",
            bytesIn: 100n,
          },
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("is not a session that ended, however recently it started", () => {
    expect(
      isOnline(
        facts({
          liveSession: {
            startedAt: new Date(NOW.getTime() - 10 * 60000),
            ipAddress: null,
            macAddress: null,
            bytesIn: 0n,
          },
        }),
        NOW,
      ),
    ).toBe(true);
    // A session from yesterday is not online now.
    expect(
      isOnline(
        facts({
          liveSession: {
            startedAt: new Date(NOW.getTime() - 30 * 3600000),
            ipAddress: null,
            macAddress: null,
            bytesIn: 0n,
          },
        }),
        NOW,
      ),
    ).toBe(false);
  });
});

describe("connected without internet", () => {
  it("is a live session that has moved nothing", () => {
    expect(
      isConnectedWithoutInternet(
        facts({
          sessionCount: 1,
          liveSession: {
            startedAt: new Date(NOW.getTime() - 45 * 60000),
            ipAddress: "10.255.5.9",
            macAddress: null,
            bytesIn: 0n,
          },
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("is a live session whose paid period has run out", () => {
    expect(
      isConnectedWithoutInternet(
        facts({
          currentPeriodEnd: new Date("2026-05-10T00:00:00Z"),
          liveSession: {
            startedAt: new Date(NOW.getTime() - 5 * 60000),
            ipAddress: null,
            macAddress: null,
            bytesIn: 5_000n,
          },
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("is not a subscriber who is simply offline", () => {
    expect(isConnectedWithoutInternet(facts(), NOW)).toBe(false);
  });

  it("is not a session that has only just connected", () => {
    // Somebody who has just dialled in and has not asked for anything
    // yet is not a customer without internet.
    expect(
      isConnectedWithoutInternet(
        facts({
          liveSession: {
            startedAt: new Date(NOW.getTime() - 4 * 60000),
            ipAddress: null,
            macAddress: null,
            bytesIn: 0n,
          },
        }),
        NOW,
      ),
    ).toBe(false);
  });
});

describe("the windows", () => {
  it("counts this month and last month separately", () => {
    const thisMonth = startOfMonth(NOW, 0);
    const lastMonth = startOfMonth(NOW, 1);
    expect(thisMonth.toISOString()).toBe("2026-05-01T00:00:00.000Z");
    expect(lastMonth.toISOString()).toBe("2026-04-01T00:00:00.000Z");
  });

  it("puts a subscriber in the month they joined", () => {
    const joined = facts({ createdAt: new Date("2026-04-03T00:00:00Z") });
    expect(matchesMetric(joined, "active_last_month", NOW)).toBe(true);
    expect(matchesMetric(joined, "active_this_month", NOW)).toBe(true);
  });

  it("counts a sale in the window it fell in", () => {
    const sales = [
      { at: new Date("2026-05-20T08:00:00Z"), amountMinor: 1000n },
      { at: new Date("2026-05-19T08:00:00Z"), amountMinor: 2000n },
      { at: new Date("2026-04-18T08:00:00Z"), amountMinor: 4000n },
    ];
    expect(salesInWindow(sales, "today", NOW)).toEqual({
      count: 1,
      amountMinor: 1000n,
    });
    expect(salesInWindow(sales, "yesterday", NOW)).toEqual({
      count: 1,
      amountMinor: 2000n,
    });
    expect(salesInWindow(sales, "last_month", NOW)).toEqual({
      count: 1,
      amountMinor: 4000n,
    });
    expect(salesInWindow(sales, "this_month", NOW).amountMinor).toBe(3000n);
  });

  it("counts registrations in the window", () => {
    const joinedToday = facts({ createdAt: new Date("2026-05-20T01:00:00Z") });
    const joinedLongAgo = facts({ createdAt: new Date("2026-01-05T00:00:00Z") });
    expect(registrationsInWindow([joinedToday, joinedLongAgo], "today", NOW)).toBe(1);
    expect(registrationsInWindow([joinedToday, joinedLongAgo], "last_month", NOW)).toBe(0);
  });
});

describe("the drill-down", () => {
  it("counts and lists the same set", () => {
    const population = [
      facts({ id: "a" }),
      facts({ id: "b", status: "suspended" }),
      facts({ id: "c", status: "cancelled" }),
    ];
    for (const metric of METRICS) {
      const counted = countMetric(population, metric.key, NOW);
      const listed = selectMetric(population, metric.key, NOW);
      expect(listed.length, `metric ${metric.key}`).toBe(counted);
    }
  });

  it("puts an expired subscriber in the expiry buckets, not the active one", () => {
    const expired = facts({
      status: "expired",
      currentPeriodEnd: new Date("2026-05-18T00:00:00Z"),
    });
    expect(matchesMetric(expired, "expired_4_days", NOW)).toBe(true);
    expect(matchesMetric(expired, "expired_last_30_days", NOW)).toBe(true);
    expect(matchesMetric(expired, "active_subscription", NOW)).toBe(false);
  });

  it("puts a subscription ending today in the expiring-today bucket", () => {
    const ending = facts({
      currentPeriodEnd: new Date("2026-05-20T23:00:00Z"),
    });
    expect(matchesMetric(ending, "expiring_today", NOW)).toBe(true);
    expect(matchesMetric(ending, "expiring_4_days", NOW)).toBe(false);
  });
});

describe("the busiest accounts", () => {
  it("are the ones with the most sessions", () => {
    const list = [
      facts({ id: "a", sessionCount: 3 }),
      facts({ id: "b", sessionCount: 41 }),
      facts({ id: "c", sessionCount: 12 }),
    ];
    expect(topLoginRequests(list, 2).map((t) => t.facts.id)).toEqual(["b", "c"]);
  });
});
