import { describe, it, expect } from "vitest";
import {
  CHART_CODES,
  MissingLedgerAccountError,
  mirrorLines,
  normalizeLines,
  postLedgerEntry,
  postPayment,
  postServiceDelivery,
  resolveAccounts,
  reverseEntry,
} from "./posting";
import { assertBalanced } from "./ledger";
import type { TenantClient } from "@/lib/db";

// ---------------------------------------------------------------------------
// A fake transaction client.
//
// The tests assert on what would be written, not on a database. The fake
// records the rows the code creates, so a test can check the debit and the
// credit of every line without a live Postgres.
// ---------------------------------------------------------------------------

interface FakeLine {
  accountId: string;
  debitMinor: bigint;
  creditMinor: bigint;
  memo: string | null;
}

interface FakeEntry {
  id: string;
  tenantId: string;
  entryDate: Date;
  memo: string;
  reference: string | null;
  paymentId: string | null;
  reversesId: string | null;
  lines: FakeLine[];
}

interface FakeState {
  accounts: Array<{ id: string; tenantId: string; code: string }>;
  entries: FakeEntry[];
  fiscalPeriods: Array<{
    name: string;
    tenantId: string;
    status: string;
    startsOn: Date;
    endsOn: Date;
  }>;
  nextId: number;
}

function newState(): FakeState {
  return { accounts: [], entries: [], fiscalPeriods: [], nextId: 1 };
}

function fakeTx(state: FakeState): TenantClient {
  const tx = {
    $queryRaw: async () => [],

    ledgerAccount: {
      findMany: async ({ where }: any) =>
        state.accounts
          .filter(
            (a) =>
              a.tenantId === where.tenantId &&
              where.code.in.includes(a.code),
          )
          .map((a) => ({ id: a.id, code: a.code })),
    },

    journalEntry: {
      findFirst: async ({ where }: any) => {
        const match = state.entries.find((entry) => {
          if (where.id && entry.id !== where.id) return false;
          if (where.tenantId && entry.tenantId !== where.tenantId) return false;
          if (
            where.reference !== undefined &&
            entry.reference !== where.reference
          ) {
            return false;
          }
          if (where.reversesId && entry.reversesId !== where.reversesId) {
            return false;
          }
          return true;
        });
        return match
          ? { ...match, _count: { lines: match.lines.length } }
          : null;
      },

      create: async ({ data }: any) => {
        const id = `entry-${state.nextId++}`;
        const entry: FakeEntry = {
          id,
          tenantId: data.tenantId,
          entryDate: data.entryDate,
          memo: data.memo,
          reference: data.reference ?? null,
          paymentId: data.paymentId ?? null,
          reversesId: data.reversesId ?? null,
          lines: (data.lines?.create ?? []).map((line: any) => ({
            accountId: line.accountId,
            debitMinor: line.debitMinor,
            creditMinor: line.creditMinor,
            memo: line.memo ?? null,
          })),
        };
        state.entries.push(entry);
        return { id };
      },
    },

    fiscalPeriod: {
      findFirst: async ({ where }: any) => {
        const match = state.fiscalPeriods.find((period) => {
          if (period.tenantId !== where.tenantId) return false;
          if (where.status && period.status !== where.status) return false;
          if (where.startsOn?.lte && period.startsOn > where.startsOn.lte) {
            return false;
          }
          if (where.endsOn?.gte && period.endsOn < where.endsOn.gte) {
            return false;
          }
          return true;
        });
        return match ? { name: match.name } : null;
      },
    },
  };

  return tx as unknown as TenantClient;
}

const TENANT = "tenant-1";

function seedChart(state: FakeState, codes = Object.values(CHART_CODES)) {
  for (const code of codes) {
    state.accounts.push({ id: `account-${code}`, tenantId: TENANT, code });
  }
}

describe("resolveAccounts", () => {
  it("resolves the seeded chart of accounts by code", async () => {
    const state = newState();
    seedChart(state);

    const resolved = await resolveAccounts(
      fakeTx(state),
      TENANT,
      [CHART_CODES.cash, CHART_CODES.accountsReceivable],
    );

    expect(resolved.get(CHART_CODES.cash)).toBe("account-1000");
    expect(resolved.get(CHART_CODES.accountsReceivable)).toBe("account-1200");
  });

  it("names the missing code instead of failing quietly", async () => {
    const state = newState();
    seedChart(state, [
      CHART_CODES.cash,
      CHART_CODES.accountsReceivable,
      CHART_CODES.deferredRevenue,
      CHART_CODES.subscriptionRevenue,
    ]);

    const failure = await resolveAccounts(
      fakeTx(state),
      TENANT,
      [
        CHART_CODES.deferredRevenue,
        CHART_CODES.vatOutput,
        CHART_CODES.subscriptionRevenue,
      ],
    ).catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(MissingLedgerAccountError);
    const error = failure as MissingLedgerAccountError;
    expect(error.codes).toEqual([CHART_CODES.vatOutput]);
    expect(error.message).toContain(CHART_CODES.vatOutput);
    expect(error.message).toContain("VAT Output");
  });

  it("does not resolve an account belonging to another tenant", async () => {
    const state = newState();
    state.accounts.push({
      id: "account-foreign",
      tenantId: "tenant-2",
      code: CHART_CODES.cash,
    });

    await expect(
      resolveAccounts(fakeTx(state), TENANT, [CHART_CODES.cash]),
    ).rejects.toBeInstanceOf(MissingLedgerAccountError);
  });
});

describe("normalizeLines", () => {
  it("coerces an absent side to zero", () => {
    const lines = normalizeLines([
      { accountId: "a", debitMinor: 100n },
      { accountId: "b", creditMinor: 100n },
    ]);

    expect(lines[0]!.debitMinor).toBe(100n);
    expect(lines[0]!.creditMinor).toBe(0n);
    expect(lines[1]!.creditMinor).toBe(100n);
    expect(lines[1]!.debitMinor).toBe(0n);
  });

  it("coerces a null side to zero rather than leaving it undefined", () => {
    const lines = normalizeLines([
      { accountId: "a", debitMinor: null, creditMinor: null },
    ]);

    expect(lines[0]!.debitMinor).toBe(0n);
    expect(lines[0]!.creditMinor).toBe(0n);
  });
});

describe("postLedgerEntry", () => {
  it("refuses to write an entry that does not balance", async () => {
    const state = newState();
    seedChart(state);

    await expect(
      postLedgerEntry(fakeTx(state), {
        tenantId: TENANT,
        entryDate: new Date("2025-01-31T00:00:00Z"),
        memo: "broken",
        lines: [
          { accountId: "account-1000", debitMinor: 100n },
          { accountId: "account-1200", creditMinor: 50n },
        ],
      }),
    ).rejects.toThrow(/does not balance/);

    expect(state.entries).toHaveLength(0);
  });

  it("writes the entry and its lines together, with the absent side zeroed", async () => {
    const state = newState();
    seedChart(state);

    const result = await postLedgerEntry(fakeTx(state), {
      tenantId: TENANT,
      entryDate: new Date("2025-01-31T00:00:00Z"),
      memo: "Payment received",
      reference: "payment:intent-1",
      lines: [
        { accountId: "account-1100", debitMinor: 150000n },
        { accountId: "account-1200", creditMinor: 150000n },
      ],
    });

    expect(result.created).toBe(true);
    expect(state.entries).toHaveLength(1);

    const entry = state.entries[0]!;
    expect(entry.lines).toHaveLength(2);
    expect(entry.lines[0]!.debitMinor).toBe(150000n);
    expect(entry.lines[0]!.creditMinor).toBe(0n);
    expect(entry.lines[1]!.creditMinor).toBe(150000n);
    expect(entry.lines[1]!.debitMinor).toBe(0n);
    expect(() => assertBalanced(entry.lines)).not.toThrow();
  });

  it("is idempotent: the same reference posts once", async () => {
    const state = newState();
    seedChart(state);

    const draft = {
      tenantId: TENANT,
      entryDate: new Date("2025-01-31T00:00:00Z"),
      memo: "Payment received",
      reference: "payment:intent-1",
      lines: [
        { accountId: "account-1100", debitMinor: 150000n },
        { accountId: "account-1200", creditMinor: 150000n },
      ],
    };

    const first = await postLedgerEntry(fakeTx(state), draft);
    const second = await postLedgerEntry(fakeTx(state), draft);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.entryId).toBe(first.entryId);
    expect(state.entries).toHaveLength(1);
  });

  it("refuses to post into a closed fiscal period", async () => {
    const state = newState();
    seedChart(state);
    state.fiscalPeriods.push({
      name: "2025-01",
      tenantId: TENANT,
      status: "closed",
      startsOn: new Date("2025-01-01T00:00:00Z"),
      endsOn: new Date("2025-01-31T23:59:59Z"),
    });

    await expect(
      postLedgerEntry(fakeTx(state), {
        tenantId: TENANT,
        entryDate: new Date("2025-01-15T00:00:00Z"),
        memo: "too late",
        lines: [
          { accountId: "account-1100", debitMinor: 100n },
          { accountId: "account-1200", creditMinor: 100n },
        ],
      }),
    ).rejects.toThrow(/closed/);

    expect(state.entries).toHaveLength(0);
  });
});

describe("postPayment", () => {
  it("moves the money from receivables into the M-Pesa float", async () => {
    const state = newState();
    seedChart(state);

    await postPayment(fakeTx(state), {
      id: "intent-1",
      tenantId: TENANT,
      customerId: "customer-1",
      amountMinor: 150000n,
      settledAt: new Date("2025-01-31T09:00:00Z"),
    });

    const entry = state.entries[0]!;
    expect(entry.reference).toBe("payment:intent-1");
    expect(entry.paymentId).toBe("intent-1");

    const float = entry.lines.find(
      (l) => l.accountId === `account-${CHART_CODES.mpesaFloat}`,
    )!;
    const receivable = entry.lines.find(
      (l) => l.accountId === `account-${CHART_CODES.accountsReceivable}`,
    )!;

    expect(float.debitMinor).toBe(150000n);
    expect(receivable.creditMinor).toBe(150000n);
    expect(() => assertBalanced(entry.lines)).not.toThrow();
  });

  it("posts to cash on hand when the caller says so", async () => {
    const state = newState();
    seedChart(state);

    await postPayment(
      fakeTx(state),
      {
        id: "intent-2",
        tenantId: TENANT,
        customerId: "customer-1",
        amountMinor: 50000n,
      },
      { cashAccountCode: CHART_CODES.cash },
    );

    const entry = state.entries[0]!;
    expect(
      entry.lines.some((l) => l.accountId === `account-${CHART_CODES.cash}`),
    ).toBe(true);
  });

  it("refuses a non-positive amount", async () => {
    const state = newState();
    seedChart(state);

    await expect(
      postPayment(fakeTx(state), {
        id: "intent-3",
        tenantId: TENANT,
        customerId: "customer-1",
        amountMinor: 0n,
      }),
    ).rejects.toThrow(/non-positive/);
  });
});

describe("postServiceDelivery", () => {
  it("recognises revenue out of deferred revenue", async () => {
    const state = newState();
    seedChart(state);

    await postServiceDelivery(fakeTx(state), {
      tenantId: TENANT,
      subscriptionId: "subscription-1",
      customerId: "customer-1",
      amountMinor: 150000n,
      reference: "service:subscription-1:2025-01-01T00:00:00.000Z",
    });

    const entry = state.entries[0]!;
    const deferred = entry.lines.find(
      (l) => l.accountId === `account-${CHART_CODES.deferredRevenue}`,
    )!;
    const revenue = entry.lines.find(
      (l) => l.accountId === `account-${CHART_CODES.subscriptionRevenue}`,
    )!;

    expect(deferred.debitMinor).toBe(150000n);
    expect(revenue.creditMinor).toBe(150000n);
    expect(() => assertBalanced(entry.lines)).not.toThrow();
  });
});

describe("reverseEntry", () => {
  it("mirrors the original and points back at it", async () => {
    const state = newState();
    seedChart(state);
    const tx = fakeTx(state);

    const original = await postLedgerEntry(tx, {
      tenantId: TENANT,
      entryDate: new Date("2025-01-31T00:00:00Z"),
      memo: "Payment received",
      reference: "payment:intent-1",
      lines: [
        { accountId: "account-1100", debitMinor: 150000n },
        { accountId: "account-1200", creditMinor: 150000n },
      ],
    });

    const reversal = await reverseEntry(
      tx,
      original.entryId,
      "the customer disputed the payment",
    );

    expect(reversal.created).toBe(true);
    expect(state.entries).toHaveLength(2);

    const reversed = state.entries[1]!;
    expect(reversed.reversesId).toBe(original.entryId);
    expect(reversed.memo).toContain("disputed");

    const float = reversed.lines.find(
      (l) => l.accountId === `account-${CHART_CODES.mpesaFloat}`,
    )!;
    const receivable = reversed.lines.find(
      (l) => l.accountId === `account-${CHART_CODES.accountsReceivable}`,
    )!;

    // The sides are swapped: the reversal undoes the original exactly.
    expect(float.creditMinor).toBe(150000n);
    expect(float.debitMinor).toBe(0n);
    expect(receivable.debitMinor).toBe(150000n);
    expect(receivable.creditMinor).toBe(0n);
    expect(() => assertBalanced(reversed.lines)).not.toThrow();
  });

  it("never edits the original entry", async () => {
    const state = newState();
    seedChart(state);
    const tx = fakeTx(state);

    const original = await postLedgerEntry(tx, {
      tenantId: TENANT,
      entryDate: new Date("2025-01-31T00:00:00Z"),
      memo: "Payment received",
      reference: "payment:intent-1",
      lines: [
        { accountId: "account-1100", debitMinor: 150000n },
        { accountId: "account-1200", creditMinor: 150000n },
      ],
    });

    await reverseEntry(tx, original.entryId, "duplicate receipt");

    const source = state.entries.find((e) => e.id === original.entryId)!;
    expect(source.memo).toBe("Payment received");
    expect(source.lines[0]!.debitMinor).toBe(150000n);
    expect(source.lines[1]!.creditMinor).toBe(150000n);
  });

  it("does not reverse the same entry twice", async () => {
    const state = newState();
    seedChart(state);
    const tx = fakeTx(state);

    const original = await postLedgerEntry(tx, {
      tenantId: TENANT,
      entryDate: new Date("2025-01-31T00:00:00Z"),
      memo: "Payment received",
      reference: "payment:intent-1",
      lines: [
        { accountId: "account-1100", debitMinor: 150000n },
        { accountId: "account-1200", creditMinor: 150000n },
      ],
    });

    const first = await reverseEntry(tx, original.entryId, "wrong amount");
    const second = await reverseEntry(tx, original.entryId, "wrong amount");

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.entryId).toBe(first.entryId);
    expect(state.entries).toHaveLength(2);
  });

  it("nets the original and its reversal to zero", async () => {
    const state = newState();
    seedChart(state);
    const tx = fakeTx(state);

    const original = await postLedgerEntry(tx, {
      tenantId: TENANT,
      entryDate: new Date("2025-01-31T00:00:00Z"),
      memo: "Payment received",
      reference: "payment:intent-1",
      lines: [
        { accountId: "account-1100", debitMinor: 150000n },
        { accountId: "account-1200", creditMinor: 150000n },
      ],
    });

    await reverseEntry(tx, original.entryId, "wrong amount");

    const all = state.entries.flatMap((e) => e.lines);
    const net = all.reduce(
      (total, line) => total + line.debitMinor - line.creditMinor,
      0n,
    );
    expect(net).toBe(0n);
  });
});

describe("mirrorLines", () => {
  it("swaps the sides of every line", () => {
    const mirrored = mirrorLines([
      { accountId: "a", debitMinor: 100n, creditMinor: 0n },
      { accountId: "b", debitMinor: 0n, creditMinor: 100n },
    ]);

    expect(mirrored[0]!.debitMinor).toBe(0n);
    expect(mirrored[0]!.creditMinor).toBe(100n);
    expect(mirrored[1]!.debitMinor).toBe(100n);
    expect(mirrored[1]!.creditMinor).toBe(0n);
    expect(() => assertBalanced(mirrored)).not.toThrow();
  });
});
