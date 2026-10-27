import { describe, it, expect } from "vitest";
import {
  buildRevenueRecognitionEntry,
  extractPeriodKeys,
  formatInvoiceNumber,
  generateInvoices,
  invoicePeriodKey,
  nextInvoiceNumber,
  planInvoices,
  proratePeriod,
  type SubscriptionForInvoicing,
} from "./invoicing";
import { assertBalanced } from "../ledger/ledger";

const TENANT = "tenant-1";
const ACCOUNTS = {
  deferredRevenue: "account-2000",
  subscriptionRevenue: "account-4000",
  vatOutput: "account-2100",
};

const PERIOD_START = new Date("2025-01-01T00:00:00Z");
const PERIOD_END = new Date("2025-02-01T00:00:00Z");

function subscription(
  overrides: Partial<SubscriptionForInvoicing> = {},
): SubscriptionForInvoicing {
  return {
    id: "subscription-1",
    customerId: "customer-1",
    planId: "plan-1",
    planName: "Home 5 Mbps",
    priceMinor: 150000n,
    status: "active",
    currentPeriodStart: PERIOD_START,
    currentPeriodEnd: PERIOD_END,
    cycleAnchor: PERIOD_START,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Proration
// ---------------------------------------------------------------------------

describe("proratePeriod", () => {
  it("charges the whole price for a period that was fully delivered", () => {
    const proration = proratePeriod({
      priceMinor: 150000n,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
    });

    expect(proration.amountMinor).toBe(150000n);
    expect(proration.ratio).toBe(1);
  });

  it("does not bill a whole month for a subscription that started mid-period", () => {
    // The customer joined on the 16th of a 31 day month, so 16 days of a
    // 31 day month were delivered.
    const proration = proratePeriod({
      priceMinor: 150000n,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      serviceStart: new Date("2025-01-16T00:00:00Z"),
    });

    expect(proration.deliveredFrom.toISOString()).toBe(
      "2025-01-16T00:00:00.000Z",
    );
    expect(proration.amountMinor).toBe(
      (150000n * 16n) / 31n,
    );
    expect(proration.amountMinor).toBeLessThan(150000n);
    expect(proration.ratio).toBeCloseTo(16 / 31, 10);
  });

  it("rounds to the nearest minor unit instead of truncating", () => {
    // Two thirds of KSh 1,000.00 is 666.67, and it must not become 666.66.
    const proration = proratePeriod({
      priceMinor: 100000n,
      periodStart: new Date("2025-01-01T00:00:00Z"),
      periodEnd: new Date("2025-01-04T00:00:00Z"),
      serviceStart: new Date("2025-01-02T00:00:00Z"),
    });

    expect(proration.amountMinor).toBe(66667n);
  });

  it("charges nothing when nothing was delivered", () => {
    const proration = proratePeriod({
      priceMinor: 150000n,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      serviceStart: PERIOD_END,
    });

    expect(proration.amountMinor).toBe(0n);
    expect(proration.ratio).toBe(0);
  });

  it("refuses a period that runs backwards", () => {
    expect(() =>
      proratePeriod({
        priceMinor: 150000n,
        periodStart: PERIOD_END,
        periodEnd: PERIOD_START,
      }),
    ).toThrow(/period/i);
  });
});

// ---------------------------------------------------------------------------
// Invoice numbers
// ---------------------------------------------------------------------------

describe("invoice numbering", () => {
  it("starts at one for a tenant with no invoices", () => {
    expect(nextInvoiceNumber([])).toBe("INV-000001");
  });

  it("continues from the highest number already issued", () => {
    expect(nextInvoiceNumber(["INV-000001", "INV-000002"])).toBe("INV-000003");
  });

  it("does not reuse a number after one was voided", () => {
    // The gap is deliberate: a voided invoice still had that number.
    expect(nextInvoiceNumber(["INV-000001", "INV-000009"])).toBe("INV-000010");
  });

  it("ignores numbers that do not follow the pattern", () => {
    expect(nextInvoiceNumber(["DRAFT-3", "manual", "INV-000004"])).toBe(
      "INV-000005",
    );
  });

  it("is sequential and unique across one run", () => {
    const { drafts } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [
        subscription({ id: "subscription-1" }),
        subscription({ id: "subscription-2" }),
        subscription({ id: "subscription-3" }),
      ],
      accounts: ACCOUNTS,
    });

    const numbers = drafts.map((d) => d.number);
    expect(numbers).toEqual(["INV-000001", "INV-000002", "INV-000003"]);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it("pads the sequence so the numbers sort", () => {
    expect(formatInvoiceNumber(42)).toBe("INV-000042");
    expect(formatInvoiceNumber(1)).toBe("INV-000001");
  });
});

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

describe("planInvoices", () => {
  it("invoices an active subscription whose period starts in the window", () => {
    const { drafts, skipped } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
    });

    expect(skipped).toHaveLength(0);
    expect(drafts).toHaveLength(1);

    const draft = drafts[0]!;
    expect(draft.subscriptionId).toBe("subscription-1");
    expect(draft.subtotalMinor).toBe(150000n);
    expect(draft.vatMinor).toBe(0n);
    expect(draft.totalMinor).toBe(150000n);
    expect(draft.periodKey).toBe(
      invoicePeriodKey("subscription-1", PERIOD_START),
    );
  });

  it("does not invoice a subscription whose period started before the window", () => {
    const { drafts, skipped } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [
        subscription({
          currentPeriodStart: new Date("2024-12-01T00:00:00Z"),
          currentPeriodEnd: PERIOD_START,
        }),
      ],
      accounts: ACCOUNTS,
    });

    expect(drafts).toHaveLength(0);
    expect(skipped[0]!.reason).toMatch(/does not start in this window/);
  });

  it("does not invoice a subscription that is not being served", () => {
    const { drafts, skipped } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription({ status: "suspended" })],
      accounts: ACCOUNTS,
    });

    expect(drafts).toHaveLength(0);
    expect(skipped[0]!.reason).toMatch(/not billable/);
  });

  it("does not invoice a free plan", () => {
    // The seeded trial plan costs nothing. An invoice with a zero total is
    // noise, not a bill.
    const { drafts, skipped } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription({ priceMinor: 0n })],
      accounts: ACCOUNTS,
    });

    expect(drafts).toHaveLength(0);
    expect(skipped[0]!.reason).toMatch(/no charge/);
  });

  it("fills the line breakdown into the invoice", () => {
    const { drafts } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
    });

    const lines = drafts[0]!.lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.amountMinor).toBe("150000");
    expect(lines[0]!.unitPriceMinor).toBe("150000");
    expect(lines[0]!.periodStart).toBe(PERIOD_START.toISOString());
    expect(lines[0]!.periodEnd).toBe(PERIOD_END.toISOString());
    expect(lines[0]!.periodKey).toBe(
      invoicePeriodKey("subscription-1", PERIOD_START),
    );
  });

  it("recognises revenue out of deferred revenue", () => {
    const { drafts } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
    });

    const entry = drafts[0]!.entry;
    const deferred = entry.lines.find(
      (l) => l.accountId === ACCOUNTS.deferredRevenue,
    )!;
    const revenue = entry.lines.find(
      (l) => l.accountId === ACCOUNTS.subscriptionRevenue,
    )!;

    expect(deferred.debitMinor).toBe(150000n);
    expect(revenue.creditMinor).toBe(150000n);
  });

  it("balances every entry it drafts", () => {
    const { drafts } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [
        subscription({ id: "subscription-1" }),
        subscription({
          id: "subscription-2",
          priceMinor: 0n,
          cycleAnchor: new Date("2025-01-10T00:00:00Z"),
        }),
      ],
      accounts: ACCOUNTS,
      vatRate: 0.16,
    });

    expect(drafts.length).toBeGreaterThan(0);
    for (const draft of drafts) {
      expect(() => assertBalanced(draft.entry.lines)).not.toThrow();
    }
  });

  it("adds the VAT output account when a rate is charged", () => {
    const { drafts } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
      vatRate: 0.16,
    });

    const draft = drafts[0]!;
    expect(draft.vatMinor).toBe(24000n);
    expect(draft.totalMinor).toBe(174000n);

    const vat = draft.entry.lines.find(
      (l) => l.accountId === ACCOUNTS.vatOutput,
    )!;
    expect(vat.creditMinor).toBe(24000n);
  });
});

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

describe("invoice idempotency", () => {
  it("bills once when the run is repeated for the same period", () => {
    const subscriptions = [subscription()];

    const first = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions,
      accounts: ACCOUNTS,
    });

    expect(first.drafts).toHaveLength(1);

    // The second run sees what the first one wrote: the invoice with its
    // lines, and the ledger entry with its reference.
    const second = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions,
      accounts: ACCOUNTS,
      existingInvoices: [
        {
          id: "invoice-1",
          subscriptionId: "subscription-1",
          number: "INV-000001",
          lines: first.drafts[0]!.lines,
        },
      ],
      postedReferences: first.drafts.map((d) => d.entry.reference ?? ""),
      existingNumbers: ["INV-000001"],
    });

    expect(second.drafts).toHaveLength(0);
    expect(second.skipped[0]!.reason).toMatch(/already/);
  });

  it("does not recognise the revenue twice even if the invoice is lost", () => {
    const first = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
    });

    const second = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
      postedReferences: first.drafts.map((d) => d.entry.reference ?? ""),
    });

    expect(second.drafts).toHaveLength(0);
    expect(second.skipped[0]!.reason).toMatch(
      /revenue .* already been recognised/i,
    );
  });

  it("uses the period key as the ledger reference, so the entry is unique", () => {
    const { drafts } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
    });

    expect(drafts[0]!.entry.reference).toBe(
      `service:subscription-1:${PERIOD_START.toISOString()}`,
    );
  });

  it("finds the period key back in a stored invoice", () => {
    const { drafts } = planInvoices({
      tenantId: TENANT,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      subscriptions: [subscription()],
      accounts: ACCOUNTS,
    });

    expect(extractPeriodKeys(drafts[0]!.lines)).toEqual([
      invoicePeriodKey("subscription-1", PERIOD_START),
    ]);
    expect(extractPeriodKeys("not an array")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The revenue entry on its own
// ---------------------------------------------------------------------------

describe("buildRevenueRecognitionEntry", () => {
  it("is a two line entry without VAT", () => {
    const entry = buildRevenueRecognitionEntry({
      tenantId: TENANT,
      entryDate: PERIOD_END,
      subscriptionId: "subscription-1",
      customerId: "customer-1",
      subtotalMinor: 150000n,
      accounts: ACCOUNTS,
    });

    expect(entry.lines).toHaveLength(2);
    expect(() => assertBalanced(entry.lines)).not.toThrow();
  });

  it("is a three line entry with VAT", () => {
    const entry = buildRevenueRecognitionEntry({
      tenantId: TENANT,
      entryDate: PERIOD_END,
      subscriptionId: "subscription-1",
      customerId: "customer-1",
      subtotalMinor: 150000n,
      vatMinor: 24000n,
      accounts: ACCOUNTS,
    });

    expect(entry.lines).toHaveLength(3);
    expect(() => assertBalanced(entry.lines)).not.toThrow();

    const deferred = entry.lines.find(
      (l) => l.accountId === ACCOUNTS.deferredRevenue,
    )!;
    expect(deferred.debitMinor).toBe(174000n);
  });

  it("refuses VAT without a VAT output account", () => {
    expect(() =>
      buildRevenueRecognitionEntry({
        tenantId: TENANT,
        entryDate: PERIOD_END,
        subscriptionId: "subscription-1",
        customerId: "customer-1",
        subtotalMinor: 150000n,
        vatMinor: 24000n,
        accounts: { ...ACCOUNTS, vatOutput: null },
      }),
    ).toThrow(/VAT output account/);
  });
});

// ---------------------------------------------------------------------------
// The database entry point
// ---------------------------------------------------------------------------

describe("generateInvoices", () => {
  it("is exported for the worker", () => {
    expect(typeof generateInvoices).toBe("function");
  });
});
