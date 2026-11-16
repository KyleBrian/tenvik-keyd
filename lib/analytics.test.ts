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

// ---------------------------------------------------------------------------
// The dashboard's new panels
// ---------------------------------------------------------------------------

import {
  cashPosition,
  revenueSeries,
  stateMix,
  planMix,
  accessMix,
  capUsageDistribution,
  voucherSummary,
  readCashPosition,
  readRevenueTrend,
  readArpuTrend,
  readArrearsAgeing,
  readSubscriberGrowth,
  readStateMix,
  readPlanMix,
  readAccessMix,
  readCapUsage,
  readTraffic,
  readVouchers,
  readHotspotRevenue,
  plural,
  formatMoneyShort,
  formatBytes,
} from "./analytics";

describe("the cash position", () => {
  it("puts the collected money against the money that has not landed", () => {
    const cash = cashPosition(
      [
        { amountMinor: 250000n, dueAt: NOW, paid: true },
        { amountMinor: 150000n, dueAt: NOW, paid: false },
      ],
      [{ amountMinor: 250000n, paidAt: NOW, reversed: false }],
      NOW,
    );

    expect(cash.billedMinor).toBe(400000n);
    expect(cash.collectedMinor).toBe(250000n);
    expect(cash.outstandingMinor).toBe(150000n);
    expect(cash.collectionRatePercent).toBeCloseTo(62.5, 2);
    expect(cash.unpaidInvoiceCount).toBe(1);
  });

  it("does not count a reversed payment as money that landed", () => {
    const cash = cashPosition(
      [{ amountMinor: 250000n, dueAt: NOW, paid: true }],
      [{ amountMinor: 250000n, paidAt: NOW, reversed: true }],
      NOW,
    );

    expect(cash.collectedMinor).toBe(0n);
    expect(cash.outstandingMinor).toBe(250000n);
  });

  it("never shows money collected in advance as money owed", () => {
    const cash = cashPosition(
      [{ amountMinor: 100000n, dueAt: NOW, paid: true }],
      [{ amountMinor: 250000n, paidAt: NOW, reversed: false }],
      NOW,
    );

    expect(cash.outstandingMinor).toBe(0n);
  });

  it("says how late the oldest unpaid invoice is", () => {
    const cash = cashPosition(
      [
        { amountMinor: 150000n, dueAt: new Date(NOW.getTime() - 45 * DAY), paid: false },
        { amountMinor: 50000n, dueAt: new Date(NOW.getTime() - 5 * DAY), paid: false },
      ],
      [],
      NOW,
    );

    expect(cash.oldestUnpaidDays).toBe(45);
  });
});

describe("the recurring revenue series", () => {
  it("ends where today's MRR ends", () => {
    // The point of the series is that the reader can check its right-hand
    // end against the MRR they already know.
    const subs = [
      sub({ id: "a", priceMinor: 250000n, startedAt: new Date("2025-08-01T00:00:00Z") }),
      sub({ id: "b", priceMinor: 150000n, startedAt: new Date("2025-09-01T00:00:00Z") }),
    ];

    const series = revenueSeries(subs, 3, NOW);
    const last = series[series.length - 1]!;

    expect(series).toHaveLength(3);
    expect(last.mrrMinor).toBe(400000n);
    expect(last.payingSubscribers).toBe(2);
  });

  it("drops a subscription from the month it left", () => {
    const subs = [
      sub({ id: "a", priceMinor: 250000n, startedAt: new Date("2025-01-01T00:00:00Z") }),
      sub({
        id: "b",
        priceMinor: 150000n,
        startedAt: new Date("2025-01-01T00:00:00Z"),
        endedAt: new Date("2025-09-10T00:00:00Z"),
        status: "cancelled",
      }),
    ];

    // August, September, October. The book is 400,000 at the end of August,
    // and 250,000 from the end of September on — the subscription that left
    // on the tenth is gone from the month it left, not the month after.
    const series = revenueSeries(subs, 3, NOW);
    expect(series[0]!.mrrMinor).toBe(400000n);
    expect(series[1]!.mrrMinor).toBe(250000n);
    expect(series[2]!.mrrMinor).toBe(250000n);
  });

  it("excludes trials", () => {
    const series = revenueSeries(
      [
        sub({ id: "a", priceMinor: 250000n }),
        sub({ id: "b", priceMinor: 0n, isTrial: true }),
      ],
      1,
      NOW,
    );
    expect(series[0]!.payingSubscribers).toBe(1);
  });

  it("divides the revenue by the paying subscribers for the ARPU", () => {
    const series = revenueSeries(
      [
        sub({ id: "a", priceMinor: 250000n }),
        sub({ id: "b", priceMinor: 150000n }),
      ],
      1,
      NOW,
    );
    expect(series[0]!.arpuMinor).toBe(200000n);
  });
});

describe("the state of the book", () => {
  it("counts a trial as a trial, not as a paying subscriber", () => {
    const mix = stateMix([
      sub({ id: "a", status: "active" }),
      sub({ id: "b", status: "active", isTrial: true }),
      sub({ id: "c", status: "suspended" }),
      sub({ id: "d", status: "expired" }),
      sub({ id: "e", status: "cancelled" }),
    ]);

    expect(mix.active).toBe(1);
    expect(mix.trial).toBe(1);
    expect(mix.suspended).toBe(1);
    expect(mix.expired).toBe(1);
    expect(mix.cancelled).toBe(1);
    expect(mix.total).toBe(5);
  });
});

describe("the plan mix", () => {
  it("counts the paying subscribers on each plan", () => {
    const rows = planMix([
      sub({ id: "a", planName: "Home 5", priceMinor: 150000n }),
      sub({ id: "b", planName: "Home 5", priceMinor: 150000n }),
      sub({ id: "c", planName: "Home 10", priceMinor: 250000n }),
      sub({ id: "d", planName: "Home 10", priceMinor: 250000n, isTrial: true }),
    ]);

    expect(rows[0]!.plan).toBe("Home 5");
    expect(rows[0]!.subscribers).toBe(2);
    expect(rows[0]!.mrrMinor).toBe(300000n);
    expect(rows[1]!.plan).toBe("Home 10");
    expect(rows[1]!.subscribers).toBe(1);
  });
});

describe("the connection mix", () => {
  it("counts only the live connections", () => {
    const mix = accessMix([
      sub({ id: "a", accessType: "pppoe", connectionType: "fiber" }),
      sub({ id: "b", accessType: "pppoe", connectionType: "wireless" }),
      sub({
        id: "c",
        status: "cancelled",
        accessType: "hotspot",
        connectionType: "wireless",
      }),
    ]);

    expect(mix.live).toBe(2);
    expect(mix.accessTypes[0]!.label).toBe("PPPoE");
    expect(mix.accessTypes[0]!.count).toBe(2);
    expect(mix.connectionTypes.map((c) => c.count)).toEqual([1, 1]);
  });

  it("does not drop a connection nobody has classified", () => {
    const mix = accessMix([sub({ id: "a", accessType: null, connectionType: null })]);

    expect(mix.live).toBe(1);
    expect(mix.accessTypes[0]!.count).toBe(1);
  });
});

describe("data against the cap", () => {
  const CAP = 100_000n;

  it("puts each subscriber in the bucket their usage falls in", () => {
    const usage = capUsageDistribution([
      { subscriptionId: "a", planName: "Home", usedBytes: 10_000n, capBytes: CAP },
      { subscriptionId: "b", planName: "Home", usedBytes: 40_000n, capBytes: CAP },
      { subscriptionId: "c", planName: "Home", usedBytes: 60_000n, capBytes: CAP },
      { subscriptionId: "d", planName: "Home", usedBytes: 90_000n, capBytes: CAP },
      { subscriptionId: "e", planName: "Home", usedBytes: 150_000n, capBytes: CAP },
    ]);

    expect(usage.buckets.map((b) => b.count)).toEqual([1, 1, 1, 1, 1]);
    expect(usage.overCap).toBe(1);
    expect(usage.nearCap).toBe(2);
    expect(usage.subscribers).toBe(5);
  });

  it("adds up several rollups for the same subscriber", () => {
    // A subscriber metered twice in a period used that much in the period.
    // Counting them twice would put one heavy user in two buckets at once.
    const usage = capUsageDistribution([
      { subscriptionId: "a", planName: "Home", usedBytes: 60_000n, capBytes: CAP },
      { subscriptionId: "a", planName: "Home", usedBytes: 60_000n, capBytes: CAP },
    ]);

    expect(usage.subscribers).toBe(1);
    expect(usage.overCap).toBe(1);
    expect(usage.totalBytes).toBe(120_000n);
  });

  it("leaves a plan with no cap out of the buckets", () => {
    const usage = capUsageDistribution([
      { subscriptionId: "a", planName: "Unlimited", usedBytes: 5_000_000n, capBytes: 0n },
    ]);

    expect(usage.uncapped).toBe(1);
    expect(usage.subscribers).toBe(0);
    expect(usage.totalBytes).toBe(5_000_000n);
  });

  it("finds the middle subscriber", () => {
    const usage = capUsageDistribution([
      { subscriptionId: "a", planName: "Home", usedBytes: 10_000n, capBytes: CAP },
      { subscriptionId: "b", planName: "Home", usedBytes: 50_000n, capBytes: CAP },
      { subscriptionId: "c", planName: "Home", usedBytes: 90_000n, capBytes: CAP },
    ]);

    expect(usage.medianPercent).toBe(50);
  });
});

describe("the hotspot shelf", () => {
  it("separates the shelf from the sales", () => {
    const summary = voucherSummary([
      { status: "unused", priceMinor: 5000n, accessType: "hotspot", createdAt: NOW, redeemedAt: null },
      { status: "unused", priceMinor: 5000n, accessType: "hotspot", createdAt: NOW, redeemedAt: null },
      { status: "active", priceMinor: 5000n, accessType: "hotspot", createdAt: NOW, redeemedAt: NOW },
      { status: "expired", priceMinor: 5000n, accessType: "hotspot", createdAt: NOW, redeemedAt: null },
    ]);

    expect(summary.total).toBe(4);
    expect(summary.onShelfCount).toBe(2);
    expect(summary.onShelfValue).toBe(10000n);
    expect(summary.redeemedCount).toBe(1);
    expect(summary.redeemedValue).toBe(5000n);
    expect(summary.expiredCount).toBe(1);
  });

  it("counts the sales in the recent windows", () => {
    const summary = voucherSummary(
      [
        { status: "active", priceMinor: 5000n, accessType: "hotspot", createdAt: NOW, redeemedAt: NOW },
        {
          status: "active",
          priceMinor: 5000n,
          accessType: "hotspot",
          createdAt: NOW,
          redeemedAt: new Date(NOW.getTime() - 20 * DAY),
        },
        {
          status: "active",
          priceMinor: 5000n,
          accessType: "hotspot",
          createdAt: NOW,
          redeemedAt: new Date(NOW.getTime() - 60 * DAY),
        },
      ],
      NOW,
    );

    expect(summary.soldLast7Count).toBe(1);
    expect(summary.soldLast30Count).toBe(2);
  });

  it("draws one row per day for the last fortnight", () => {
    const summary = voucherSummary([], NOW);
    expect(summary.byDay).toHaveLength(14);
    expect(summary.byDay[13]!.day).toBe("2025-10-17");
  });
});

describe("the readings", () => {
  it("says what was collected and what is still owing", () => {
    // The sentence the owner asked for, computed rather than typed.
    const cash = cashPosition(
      [
        { amountMinor: 3250000n, dueAt: NOW, paid: true },
        { amountMinor: 150000n, dueAt: new Date(NOW.getTime() - 45 * DAY), paid: false },
      ],
      [{ amountMinor: 3250000n, paidAt: NOW, reversed: false }],
      NOW,
    );

    expect(readCashPosition(cash)).toBe(
      "Collected 96% of what was billed (KES 32,500 of KES 34,000). The KES 1,500 still owing is 1 invoice, 45 days late.",
    );
  });

  it("says there is nothing to read when nothing has been billed", () => {
    expect(readCashPosition(cashPosition([], [], NOW))).toContain(
      "Nothing has been billed",
    );
  });

  it("says the revenue grew, and by how much", () => {
    const series = revenueSeries(
      [
        sub({ id: "a", priceMinor: 500000n, startedAt: new Date("2025-05-01T00:00:00Z") }),
        sub({ id: "b", priceMinor: 2900000n, startedAt: new Date("2025-10-01T00:00:00Z") }),
      ],
      6,
      NOW,
    );

    expect(readRevenueTrend(series)).toContain("grew from KES 5,000");
    expect(readRevenueTrend(series)).toContain("KES 34,000");
  });

  it("says when the average revenue per subscriber has fallen", () => {
    const series = revenueSeries(
      [
        sub({ id: "a", priceMinor: 500000n, startedAt: new Date("2025-05-01T00:00:00Z") }),
        sub({ id: "b", priceMinor: 100000n, startedAt: new Date("2025-10-01T00:00:00Z") }),
      ],
      6,
      NOW,
    );

    expect(readArpuTrend(series)).toContain("has fallen");
  });

  it("says how the money is ageing", () => {
    const reading = readArrearsAgeing(
      [
        { label: "1-30 days", amountMinor: 0n, count: 0 },
        { label: "31-60 days", amountMinor: 150000n, count: 1 },
        { label: "61-90 days", amountMinor: 0n, count: 0 },
        { label: "90+ days", amountMinor: 0n, count: 0 },
      ],
      45,
    );

    expect(reading).toContain("KES 1,500 is still owing");
    expect(reading).toContain("45 days late");
    expect(reading).toContain("31 to 60 days");
  });

  it("says who joined and who left", () => {
    const reading = readSubscriberGrowth([
      { month: "2025-09", added: 3, churned: 1, net: 2 },
      { month: "2025-10", added: 2, churned: 0, net: 2 },
    ]);

    expect(reading).toContain("5 subscribers joined");
    expect(reading).toContain("1 subscriber left");
  });

  it("says how the book divides up", () => {
    const reading = readStateMix(
      stateMix([
        sub({ id: "a" }),
        sub({ id: "b", isTrial: true }),
        sub({ id: "c", status: "suspended" }),
        sub({ id: "d", status: "cancelled" }),
      ]),
    );

    expect(reading).toContain("1 of 4 subscriptions are paying");
    expect(reading).toContain("1 on a free trial");
  });

  it("says what the busiest plan is worth", () => {
    const reading = readPlanMix([
      { plan: "Home 5", subscribers: 10, mrrMinor: 1500000n },
      { plan: "Business", subscribers: 2, mrrMinor: 1000000n },
    ]);

    expect(reading).toContain("83% of the paying base");
    expect(reading).toContain("60% of the revenue");
  });

  it("says how the subscribers connect", () => {
    const reading = readAccessMix(
      accessMix([
        sub({ id: "a", accessType: "pppoe", connectionType: "fiber" }),
        sub({ id: "b", accessType: "pppoe", connectionType: "fiber" }),
      ]),
    );

    expect(reading).toContain("2 live connections");
    expect(reading).toContain("2 Fibre");
  });

  it("says how many are over their cap", () => {
    const usage = capUsageDistribution([
      { subscriptionId: "a", planName: "Home", usedBytes: 10_000n, capBytes: 100_000n },
      { subscriptionId: "b", planName: "Home", usedBytes: 150_000n, capBytes: 100_000n },
    ]);

    expect(readCapUsage(usage)).toContain("1 of the 2 metered subscribers");
    expect(readCapUsage(usage)).toContain("over their monthly cap");
  });

  it("says how much traffic moved", () => {
    const usage = capUsageDistribution([
      { subscriptionId: "a", planName: "Home", usedBytes: 2n * 1024n ** 3n, capBytes: 100_000n },
    ]);

    expect(readTraffic(usage)).toContain("2 GB");
  });

  it("says what the hotspot shelf looks like", () => {
    const summary = voucherSummary(
      [
        { status: "unused", priceMinor: 5000n, accessType: "hotspot", createdAt: NOW, redeemedAt: null },
        { status: "active", priceMinor: 5000n, accessType: "hotspot", createdAt: NOW, redeemedAt: NOW },
      ],
      NOW,
    );

    expect(readVouchers(summary)).toContain("1 voucher of 2 has been redeemed");
    expect(readVouchers(summary)).toContain("still on the shelf");
    expect(readHotspotRevenue(summary)).toContain("KES 50");
  });
});

describe("words", () => {
  it("pluralises a count", () => {
    expect(plural(1, "invoice")).toBe("1 invoice");
    expect(plural(3, "invoice")).toBe("3 invoices");
    expect(plural(2, "subscriber", "subscribers")).toBe("2 subscribers");
  });

  it("drops the cents when there are none", () => {
    expect(formatMoneyShort(150000n)).toBe("KES 1,500");
    expect(formatMoneyShort(150050n)).toBe("KES 1,500.50");
  });

  it("says how much data in the biggest sensible unit", () => {
    expect(formatBytes(1024n ** 3n)).toBe("1 GB");
    expect(formatBytes(2_960_983_588_864n)).toBe("2.69 TB");
    expect(formatBytes(512n)).toBe("512 B");
  });
});

import {
  collectionsByMonth,
  readCollectionsByMonth,
  subscriberSeries,
  readSubscriberSeries,
} from "./analytics";

describe("billed against collected", () => {
  it("puts the invoices and the payments on the same axis", () => {
    const series = collectionsByMonth(
      [
        {
          amountMinor: 3400000n,
          dueAt: NOW,
          paid: true,
          issuedAt: new Date("2025-10-02T00:00:00Z"),
        },
      ],
      [
        {
          amountMinor: 3250000n,
          paidAt: new Date("2025-10-05T00:00:00Z"),
          reversed: false,
        },
      ],
      3,
      NOW,
    );

    const october = series.find((m) => m.month === "2025-10")!;
    expect(october.billedMinor).toBe(3400000n);
    expect(october.collectedMinor).toBe(3250000n);
    expect(october.gapMinor).toBe(150000n);
  });

  it("counts an invoice in the month it was due when it has no issue date", () => {
    const series = collectionsByMonth(
      [{ amountMinor: 100000n, dueAt: new Date("2025-10-15T00:00:00Z"), paid: true }],
      [],
      3,
      NOW,
    );

    const october = series.find((m) => m.month === "2025-10")!;
    expect(october.billedMinor).toBe(100000n);
  });

  it("says what was billed and how much of it landed", () => {
    const series = collectionsByMonth(
      [
        {
          amountMinor: 3400000n,
          dueAt: NOW,
          paid: true,
          issuedAt: new Date("2025-10-02T00:00:00Z"),
        },
      ],
      [
        {
          amountMinor: 3250000n,
          paidAt: new Date("2025-10-05T00:00:00Z"),
          reversed: false,
        },
      ],
      3,
      NOW,
    );

    expect(readCollectionsByMonth(series)).toBe(
      "KES 34,000 was billed in Oct and KES 32,500 of it has landed, leaving KES 1,500 outstanding.",
    );
  });
});

describe("the book over time", () => {
  it("counts every subscription alive at the end of the month", () => {
    const subs = [
      sub({ id: "a", startedAt: new Date("2025-01-01T00:00:00Z") }),
      sub({ id: "b", startedAt: new Date("2025-09-01T00:00:00Z"), isTrial: true }),
      sub({
        id: "c",
        startedAt: new Date("2025-01-01T00:00:00Z"),
        endedAt: new Date("2025-09-10T00:00:00Z"),
        status: "cancelled",
      }),
    ];

    const series = subscriberSeries(subs, 3, NOW);
    expect(series[0]!.total).toBe(2); // a and c
    expect(series[0]!.paying).toBe(2); // c had not left yet
    expect(series[2]!.total).toBe(2); // a and the trial
    expect(series[2]!.paying).toBe(1); // the trial is not paying
  });

  it("says how the book has grown", () => {
    const subs = [
      sub({ id: "a", startedAt: new Date("2025-05-01T00:00:00Z") }),
      sub({ id: "b", startedAt: new Date("2025-10-01T00:00:00Z") }),
    ];

    const series = subscriberSeries(subs, 6, NOW);
    expect(readSubscriberSeries(series)).toContain("grown from 1 subscription");
    expect(readSubscriberSeries(series)).toContain("2 subscriptions now");
  });
});

import { readRevenueConcentration } from "./analytics";

describe("revenue concentration", () => {
  it("says how much of the revenue rests on one package", () => {
    const reading = readRevenueConcentration([
      { plan: "Home 5", subscribers: 11, mrrMinor: 1650000n },
      { plan: "Home 10", subscribers: 5, mrrMinor: 1250000n },
      { plan: "Business 20", subscribers: 1, mrrMinor: 500000n },
    ]);

    expect(reading).toContain("48% of the revenue");
    expect(reading).toContain("Home 5");
    expect(reading).toContain("2 other packages");
  });
});
