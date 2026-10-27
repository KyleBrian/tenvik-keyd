import { describe, it, expect } from "vitest";
import {
  calculateProration,
  advancePeriod,
  formatMinor,
  applyPlanChange,
} from "./proration";
import {
  assertBalanced,
  buildPaymentEntry,
  buildReversalEntry,
  toMikrotikRateLimit,
  trialBalance,
} from "../ledger/ledger";
import {
  projectPlanToAttributes,
  normalizeSessionId,
  fupThrottle,
} from "../radius/provisioner";

const KES = (n: number) => BigInt(n * 100);

describe("calculateProration", () => {
  const periodStart = new Date("2025-01-01T00:00:00Z");
  const periodEnd = new Date("2025-01-11T00:00:00Z");

  it("charges only for the part of the period still ahead", () => {
    const p = calculateProration({
      currentPriceMinor: KES(1500),
      newPriceMinor: KES(2500),
      periodStart,
      periodEnd,
      changeDate: periodStart,
    });

    expect(p.creditMinor).toBe(KES(1500));
    expect(p.chargeMinor).toBe(KES(2500));
    expect(p.netMinor).toBe(KES(1000));
  });

  it("splits the price by the fraction of the period that remains", () => {
    const p = calculateProration({
      currentPriceMinor: KES(1500),
      newPriceMinor: KES(2500),
      periodStart,
      periodEnd,
      changeDate: new Date("2025-01-06T00:00:00Z"),
    });

    expect(p.creditMinor).toBe(KES(750));
    expect(p.chargeMinor).toBe(KES(1250));
    expect(p.netMinor).toBe(KES(500));
  });

  it("costs nothing on the last day of the period", () => {
    const p = calculateProration({
      currentPriceMinor: KES(1500),
      newPriceMinor: KES(2500),
      periodStart,
      periodEnd,
      changeDate: periodEnd,
    });

    expect(p.creditMinor).toBe(0n);
    expect(p.chargeMinor).toBe(0n);
    expect(p.netMinor).toBe(0n);
  });

  it("rounds to the nearest cent instead of truncating", () => {
    // Two thirds of KSh 1,000.00 is 666.67, and it must not become 666.66.
    const p = calculateProration({
      currentPriceMinor: KES(1000),
      newPriceMinor: 0n,
      periodStart: new Date("2025-01-01T00:00:00Z"),
      periodEnd: new Date("2025-01-04T00:00:00Z"),
      changeDate: new Date("2025-01-02T00:00:00Z"),
    });

    expect(p.creditMinor).toBe(66667n);
  });

  it("never credits more than the period that is left", () => {
    const p = calculateProration({
      currentPriceMinor: KES(1500),
      newPriceMinor: KES(2500),
      periodStart,
      periodEnd,
      changeDate: new Date("2025-02-20T00:00:00Z"),
    });

    expect(p.creditMinor).toBe(0n);
    expect(p.chargeMinor).toBe(0n);
  });
});

describe("advancePeriod", () => {
  it("derives the month length from the calendar, not from 30 days", () => {
    const p = advancePeriod(
      new Date("2025-01-15T00:00:00Z"),
      "month",
      new Date("2025-01-15T00:00:00Z"),
    );

    expect(p.start.toISOString().slice(0, 10)).toBe("2025-01-15");
    expect(p.end.toISOString().slice(0, 10)).toBe("2025-02-15");
  });

  it("clamps 31 January to the last day of a short month", () => {
    const p = advancePeriod(
      new Date("2025-01-31T00:00:00Z"),
      "month",
      new Date("2025-01-31T00:00:00Z"),
    );

    expect(p.end.toISOString().slice(0, 10)).toBe("2025-02-28");
  });

  it("gives February its 29 days in a leap year", () => {
    const p = advancePeriod(
      new Date("2024-01-31T00:00:00Z"),
      "month",
      new Date("2024-01-31T00:00:00Z"),
    );

    expect(p.end.toISOString().slice(0, 10)).toBe("2024-02-29");
  });

  it("does not roll 29 February into March when the year advances", () => {
    const p = advancePeriod(
      new Date("2024-02-29T00:00:00Z"),
      "year",
      new Date("2024-02-29T00:00:00Z"),
    );

    expect(p.end.toISOString().slice(0, 10)).toBe("2025-02-28");
  });

  it("keeps the cycle day when a short month lands in the middle", () => {
    const p = advancePeriod(
      new Date("2025-01-31T00:00:00Z"),
      "month",
      new Date("2025-03-15T00:00:00Z"),
    );

    expect(p.start.toISOString().slice(0, 10)).toBe("2025-02-28");
    expect(p.end.toISOString().slice(0, 10)).toBe("2025-03-31");
  });

  it("advances a week", () => {
    const p = advancePeriod(
      new Date("2025-01-01T00:00:00Z"),
      "week",
      new Date("2025-01-01T00:00:00Z"),
    );

    expect(p.end.toISOString().slice(0, 10)).toBe("2025-01-08");
  });
});

describe("applyPlanChange", () => {
  const base = {
    currentPriceMinor: KES(1500),
    newPriceMinor: KES(2500),
    periodStart: new Date("2025-01-01T00:00:00Z"),
    periodEnd: new Date("2025-02-01T00:00:00Z"),
    changeDate: new Date("2025-01-10T00:00:00Z"),
  };

  it("schedules a period-end change without touching the ledger", () => {
    const change = applyPlanChange({ ...base, strategy: "period_end" });

    expect(change.proration).toBeNull();
    expect(change.effectiveAt.toISOString()).toBe("2025-02-01T00:00:00.000Z");
  });

  it("prorates an immediate change", () => {
    const change = applyPlanChange({ ...base, strategy: "immediate" });

    expect(change.proration).not.toBeNull();
    expect(change.proration?.netMinor).toBeGreaterThan(0n);
    expect(change.effectiveAt.toISOString()).toBe("2025-01-10T00:00:00.000Z");
  });
});

describe("formatMinor", () => {
  it("formats minor units as currency with two decimals", () => {
    expect(formatMinor(KES(1500))).toBe("KES 1,500.00");
  });

  it("keeps the sign on a credit", () => {
    expect(formatMinor(-KES(1500))).toBe("-KES 1,500.00");
  });

  it("formats zero", () => {
    expect(formatMinor(0n)).toBe("KES 0.00");
  });
});

// ---------------------------------------------------------------------------
// Ledger + RADIUS regressions
//
// These cover bugs that were found during implementation and would otherwise
// surface as a failed month-end close rather than a failing test.
// ---------------------------------------------------------------------------

describe("ledger entries", () => {
  const payment = () =>
    buildPaymentEntry({
      tenantId: "t1",
      entryDate: new Date("2025-01-15T00:00:00Z"),
      paymentId: "p1",
      customerId: "c1",
      amountMinor: KES(1500),
      accounts: { cash: "a-cash", accountsReceivable: "a-ar" },
    });

  it("builds a balanced payment entry", () => {
    expect(() => assertBalanced(payment().lines)).not.toThrow();
  });

  it("nets a settled payment to zero in the trial balance", () => {
    // Regression: lines populate only one side each, so trialBalance must
    // coalesce the absent side to 0n instead of doing bigint + undefined.
    const balances = trialBalance(payment().lines);
    const total = [...balances.values()].reduce((a, b) => a + b, 0n);
    expect(total).toBe(0n);
  });

  it("reverses by referencing the original, never by editing it", () => {
    const reversal = buildReversalEntry({
      tenantId: "t1",
      entryDate: new Date("2025-01-20T00:00:00Z"),
      originalEntryId: "e1",
      paymentId: "p1",
      amountMinor: KES(1500),
      accounts: { cash: "a-cash", accountsReceivable: "a-ar" },
    });
    expect(() => assertBalanced(reversal.lines)).not.toThrow();
    expect(reversal.reversesId).toBe("e1");
  });
});

describe("RADIUS projection", () => {
  it("renders 20 Mbps as 2M/20M, not 20k (absolute suffixes)", () => {
    // Regression: treating k/M as relative delivered 1/1000th of the bandwidth.
    expect(toMikrotikRateLimit(20000, 2000)).toBe("2M/20M");
    expect(toMikrotikRateLimit(512, 512)).toBe("512k/512k");
  });

  it("emits WISPr attributes in bits per second for portability", () => {
    const attrs = projectPlanToAttributes(
      { downloadKbps: 20000, uploadKbps: 2000 },
      "wISPr",
    );
    expect(attrs.find((a) => a.attribute === "WISPr-Bandwidth-Max-Down")?.value).toBe(
      "20000000",
    );
  });

  it("normalises RouterOS session ids before CoA", () => {
    expect(normalizeSessionId("0xD6D83C1EBF4F")).toBe("d6d83c1ebf4f");
  });

  it("throttles only after the cap is reached", () => {
    expect(fupThrottle(50n, 100n, 512)).toHaveLength(0);
    expect(fupThrottle(150n, 100n, 512)).toHaveLength(1);
    expect(fupThrottle(9999n, 0n, 512)).toHaveLength(0);
  });
});
