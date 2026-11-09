import { describe, it, expect } from "vitest";
import {
  calculateMrr,
  calculateArpu,
  calculateArrears,
  calculateCollectionRate,
  revenueByPlan,
  growthSeries,
  calculateGrowth,
  buildOverview,
  toSubscriptionSnapshot,
  formatMoney,
  formatMoneyCompact,
} from "./analytics";

const NOW = new Date("2025-10-17T00:00:00Z");
const DAY = 86400000;

function sub(overrides: Partial<Parameters<typeof buildOverview>[0]["subscriptions"][0]> = {}) {
  return {
    id: "s1",
    status: "active",
    priceMinor: 250000n,
    startedAt: new Date("2025-01-01T00:00:00Z"),
    endedAt: null,
    isTrial: false,
    planName: "Home 10 Mbps",
    ...overrides,
  };
}

describe("MRR and ARPU", () => {
  it("excludes trials from MRR", () => {
    // A free trial is not recurring revenue. Including it inflates MRR and
    // makes every growth metric look better than it is.
    const mrr = calculateMrr([
      sub({ priceMinor: 250000n }),
      sub({ id: "s2", priceMinor: 0n, isTrial: true }),
    ]);
    expect(mrr).toBe(250000n);
  });

  it("includes grace-period subscribers in MRR", () => {
    const mrr = calculateMrr([
      sub({ status: "active" }),
      sub({ id: "s2", status: "grace", priceMinor: 150000n }),
    ]);
    expect(mrr).toBe(400000n);
  });

  it("excludes suspended subscribers from MRR", () => {
    const mrr = calculateMrr([
      sub({ status: "active" }),
      sub({ id: "s2", status: "suspended", priceMinor: 250000n }),
    ]);
    expect(mrr).toBe(250000n);
  });

  it("divides ARPU by paying subscribers only", () => {
    const arpu = calculateArpu([
      sub({ priceMinor: 250000n }),
      sub({ id: "s2", priceMinor: 150000n }),
      sub({ id: "s3", priceMinor: 0n, isTrial: true }),
    ]);
    expect(arpu).toBe(200000n);
  });

  it("returns zero ARPU with no paying subscribers", () => {
    expect(calculateArpu([])).toBe(0n);
  });
});

describe("arrears ageing", () => {
  it("buckets unpaid invoices by how overdue they are", () => {
    const { buckets, totalMinor } = calculateArrears(
      [
        { amountMinor: 10000n, dueAt: new Date(NOW.getTime() - 10 * DAY), paid: false },
        { amountMinor: 20000n, dueAt: new Date(NOW.getTime() - 45 * DAY), paid: false },
        { amountMinor: 30000n, dueAt: new Date(NOW.getTime() - 120 * DAY), paid: false },
        { amountMinor: 40000n, dueAt: new Date(NOW.getTime() - 5 * DAY), paid: true },
      ],
      NOW,
    );

    expect(buckets[0]!.amountMinor).toBe(10000n);
    expect(buckets[1]!.amountMinor).toBe(20000n);
    expect(buckets[3]!.amountMinor).toBe(30000n);
    expect(totalMinor).toBe(60000n);
  });

  it("ignores invoices that are not yet due", () => {
    const { totalMinor } = calculateArrears(
      [{ amountMinor: 10000n, dueAt: new Date(NOW.getTime() + 5 * DAY), paid: false }],
      NOW,
    );
    expect(totalMinor).toBe(0n);
  });

  it("ignores paid invoices", () => {
    const { totalMinor } = calculateArrears(
      [{ amountMinor: 10000n, dueAt: new Date(NOW.getTime() - 60 * DAY), paid: true }],
      NOW,
    );
    expect(totalMinor).toBe(0n);
  });
});

describe("collection rate", () => {
  it("measures collected against billed", () => {
    const rate = calculateCollectionRate(
      [{ amountMinor: 100000n, dueAt: NOW, paid: true }],
      [{ amountMinor: 75000n, paidAt: NOW, reversed: false }],
    );
    expect(rate).toBeCloseTo(75, 1);
  });

  it("excludes reversed payments from collected revenue", () => {
    // The money came back. Counting it as collected is the error that makes a
    // reconciliation look green while the bank account is short.
    const rate = calculateCollectionRate(
      [{ amountMinor: 100000n, dueAt: NOW, paid: true }],
      [{ amountMinor: 100000n, paidAt: NOW, reversed: true }],
    );
    expect(rate).toBe(0);
  });

  it("returns zero when nothing was billed", () => {
    expect(calculateCollectionRate([], [])).toBe(0);
  });
});

describe("growth series", () => {
  it("attributes churn to the month the service ended", () => {
    const series = growthSeries(
      [
        sub({ id: "a", startedAt: new Date("2025-08-05T00:00:00Z") }),
        sub({
          id: "b",
          startedAt: new Date("2025-06-01T00:00:00Z"),
          endedAt: new Date("2025-09-10T00:00:00Z"),
          status: "cancelled",
        }),
      ],
      6,
      NOW,
    );

    const aug = series.find((s) => s.month === "2025-08")!;
    const sep = series.find((s) => s.month === "2025-09")!;

    expect(aug.added).toBe(1);
    expect(sep.churned).toBe(1);
    expect(sep.added).toBe(0);
  });

  it("produces the requested number of months", () => {
    expect(growthSeries([sub()], 6, NOW)).toHaveLength(6);
  });
});

describe("revenue by plan", () => {
  it("groups and sorts by MRR descending", () => {
    const result = revenueByPlan([
      sub({ id: "a", planName: "Home 5", priceMinor: 150000n }),
      sub({ id: "b", planName: "Home 10", priceMinor: 250000n }),
      sub({ id: "c", planName: "Home 10", priceMinor: 250000n }),
    ]);
    expect(result[0]!.plan).toBe("Home 10");
    expect(result[0]!.mrrMinor).toBe(500000n);
    expect(result[0]!.count).toBe(2);
  });
});

describe("overview assembly", () => {
  it("builds a coherent overview", () => {
    const o = buildOverview({
      subscriptions: [
        sub({ id: "a", priceMinor: 250000n }),
        sub({ id: "b", priceMinor: 0n, isTrial: true }),
      ],
      invoices: [{ amountMinor: 250000n, dueAt: NOW, paid: true }],
      payments: [{ amountMinor: 250000n, paidAt: NOW, reversed: false }],
      now: NOW,
    });

    expect(o.activeSubscribers).toBe(1);
    expect(o.trialSubscribers).toBe(1);
    expect(o.mrrMinor).toBe(250000n);
    expect(o.collectionRatePercent).toBeCloseTo(100, 0);
  });
});

describe("formatting", () => {
  it("formats money without float drift", () => {
    expect(formatMoney(150000n)).toBe("KES 1,500.00");
    expect(formatMoney(0n)).toBe("KES 0.00");
    expect(formatMoney(-5000n)).toBe("-KES 50.00");
  });

  it("compacts large amounts", () => {
    expect(formatMoneyCompact(150000000n)).toBe("KES 1.5M");
    expect(formatMoneyCompact(4500000n)).toBe("KES 45K");
  });
});

describe("the join date", () => {
  /**
   * The regression this guards.
   *
   * The analytics used to date a subscriber by `currentPeriodStart` — the
   * start of the period they are in right now. For a monthly subscription
   * that is always inside the last thirty days, so:
   *
   *   * every subscriber in the book counted as new in the last 30 days,
   *   * and the six-month growth chart could only ever show one spike,
   *     with five empty months in front of it.
   *
   * The join date is the cycle anchor.
   */
  const joinedInApril = toSubscriptionSnapshot({
    id: "a",
    status: "active",
    priceMinor: 150_000n,
    cycleAnchor: new Date("2026-04-09T00:00:00Z"),
    endedAt: null,
    isTrial: false,
    planName: "Home 5 Mbps",
  });

  it("is the cycle anchor, not the current billing period", () => {
    expect(joinedInApril.startedAt.toISOString()).toBe("2026-04-09T00:00:00.000Z");
  });

  it("does not make an old subscriber look new", () => {
    const growth = calculateGrowth([joinedInApril], new Date("2026-06-15T00:00:00Z"));
    expect(growth.newLast30).toBe(0);
    expect(growth.churnedLast30).toBe(0);
    expect(growth.net).toBe(0);
  });

  it("puts the subscriber in the month they joined", () => {
    const series = growthSeries(
      [joinedInApril],
      6,
      new Date("2026-06-15T00:00:00Z"),
    );
    const april = series.find((point) => point.month === "2026-04");
    expect(april?.added).toBe(1);
  });
});
