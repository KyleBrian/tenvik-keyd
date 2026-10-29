import { describe, it, expect } from "vitest";
import {
  buildRollups,
  groupByUsername,
  persistRollups,
  periodFor,
  planRollups,
  radiusDatabaseUrl,
  sessionSecondsOf,
  totalBytes,
  type AccountingRow,
  type RollupWrite,
  type UsagePeriod,
  type UsageRollupStore,
} from "./rollup";

const PERIOD_START = new Date("2025-03-01T00:00:00Z");
const PERIOD_END = new Date("2025-04-01T00:00:00Z");
const PERIOD: UsagePeriod = { periodStart: PERIOD_START, periodEnd: PERIOD_END };

function row(overrides: Partial<AccountingRow> = {}): AccountingRow {
  return {
    acctsessionid: "00000001",
    username: "acc0001",
    nasipaddress: "10.44.0.2",
    starttime: new Date("2025-03-05T10:00:00Z"),
    stoptime: new Date("2025-03-05T11:00:00Z"),
    acctinputoctets: 0n,
    acctoutputoctets: 0n,
    acctsessiontime: 0,
    acctterminatecause: "User-Request",
    ...overrides,
  };
}

/**
 * A stand-in for the Prisma transaction client.
 *
 * It implements the upsert semantics the real table has — a unique key of
 * (subscriptionId, periodStart) and a conflict that replaces the row — so
 * the idempotence of the writer can be asserted without PostgreSQL.
 */
class FakeRollupStore implements UsageRollupStore {
  readonly rows = new Map<
    string,
    {
      tenantId: string;
      subscriptionId: string;
      username: string;
      periodStart: Date;
      periodEnd: Date;
      inputOctets: bigint;
      outputOctets: bigint;
      sessionSeconds: number;
    }
  >();

  readonly calls: Array<{ create: unknown; update: unknown }> = [];

  usageRollup = {
    upsert: async (args: {
      where: {
        subscriptionId_periodStart: { subscriptionId: string; periodStart: Date };
      };
      create: {
        tenantId: string;
        subscriptionId: string;
        username: string;
        periodStart: Date;
        periodEnd: Date;
        inputOctets: bigint;
        outputOctets: bigint;
        sessionSeconds: number;
      };
      update: {
        username: string;
        periodEnd: Date;
        inputOctets: bigint;
        outputOctets: bigint;
        sessionSeconds: number;
      };
    }) => {
      this.calls.push({ create: args.create, update: args.update });

      const key = `${args.where.subscriptionId_periodStart.subscriptionId}|${args.where.subscriptionId_periodStart.periodStart.toISOString()}`;
      const existing = this.rows.get(key);

      if (existing) {
        this.rows.set(key, { ...existing, ...args.update });
      } else {
        this.rows.set(key, { ...args.create });
      }

      return this.rows.get(key);
    },
  };
}

describe("buildRollups", () => {
  it("sums the octets and the session seconds of every session in a period", () => {
    const rollups = buildRollups(
      [
        row({
          acctsessionid: "s1",
          acctinputoctets: 1_000n,
          acctoutputoctets: 2_000n,
          acctsessiontime: 60,
        }),
        row({
          acctsessionid: "s2",
          acctinputoctets: 3_000n,
          acctoutputoctets: 4_000n,
          acctsessiontime: 120,
          starttime: new Date("2025-03-06T09:00:00Z"),
        }),
        row({
          acctsessionid: "s3",
          acctinputoctets: 5_000n,
          acctoutputoctets: 6_000n,
          acctsessiontime: 30,
          starttime: new Date("2025-03-20T23:59:00Z"),
        }),
      ],
      [PERIOD],
    );

    expect(rollups).toHaveLength(1);
    expect(rollups[0]!.inputOctets).toBe(9_000n);
    expect(rollups[0]!.outputOctets).toBe(12_000n);
    expect(rollups[0]!.sessionSeconds).toBe(210);
    expect(rollups[0]!.sessions).toBe(3);
    expect(rollups[0]!.username).toBe("acc0001");
    expect(rollups[0]!.periodStart).toEqual(PERIOD_START);
    expect(rollups[0]!.periodEnd).toEqual(PERIOD_END);
  });

  it("groups by username and period", () => {
    const rollups = buildRollups(
      [
        row({ username: "acc0001", acctinputoctets: 100n, acctsessiontime: 10 }),
        row({ username: "acc0002", acctinputoctets: 200n, acctsessiontime: 20 }),
        row({
          username: "acc0001",
          acctinputoctets: 300n,
          acctsessiontime: 30,
          starttime: new Date("2025-04-02T00:00:00Z"),
        }),
      ],
      [PERIOD, { periodStart: PERIOD_END, periodEnd: new Date("2025-05-01T00:00:00Z") }],
    );

    expect(rollups).toHaveLength(3);
    expect(rollups.map((r) => `${r.username}@${r.periodStart.toISOString()}`)).toEqual([
      "acc0001@2025-03-01T00:00:00.000Z",
      "acc0001@2025-04-01T00:00:00.000Z",
      "acc0002@2025-03-01T00:00:00.000Z",
    ]);
  });

  it("ignores rows with no octets and no session time", () => {
    const rollups = buildRollups(
      [
        // A session that is still open and has moved no bytes.
        row({
          acctsessionid: "empty",
          acctinputoctets: 0n,
          acctoutputoctets: 0n,
          acctsessiontime: 0,
          stoptime: null,
        }),
        // A session that opened and closed in the same second.
        row({
          acctsessionid: "also-empty",
          acctinputoctets: 0n,
          acctoutputoctets: 0n,
          acctsessiontime: 0,
          stoptime: new Date("2025-03-05T10:00:00Z"),
        }),
      ],
      [PERIOD],
    );

    expect(rollups).toEqual([]);
  });

  it("keeps a session that used time but no bytes", () => {
    const rollups = buildRollups(
      [row({ acctinputoctets: 0n, acctoutputoctets: 0n, acctsessiontime: 45 })],
      [PERIOD],
    );

    expect(rollups).toHaveLength(1);
    expect(rollups[0]!.inputOctets).toBe(0n);
    expect(rollups[0]!.outputOctets).toBe(0n);
    expect(rollups[0]!.sessionSeconds).toBe(45);
  });

  it("ignores rows that fall outside every period", () => {
    const rollups = buildRollups(
      [
        row({
          acctinputoctets: 1_000n,
          acctsessiontime: 10,
          starttime: new Date("2025-02-28T23:59:59Z"),
        }),
        row({
          acctinputoctets: 1_000n,
          acctsessiontime: 10,
          starttime: new Date("2025-04-01T00:00:00Z"),
        }),
      ],
      [PERIOD],
    );

    expect(rollups).toEqual([]);
  });

  it("counts bytes exactly, beyond the precision of a JS number", () => {
    const huge = 8_000_000_000_000_000_000n; // 8 EB — more than 2^53 bytes.

    const rollups = buildRollups(
      [row({ acctinputoctets: huge, acctoutputoctets: huge, acctsessiontime: 1 })],
      [PERIOD],
    );

    expect(rollups[0]!.inputOctets).toBe(huge);
    expect(totalBytes(rollups[0]!)).toBe(huge * 2n);
    // A number would have lost the low bits here.
    expect(totalBytes(rollups[0]!).toString()).toBe("16000000000000000000");
  });

  it("produces the same totals when the same rows are rolled up again", () => {
    const rows = [
      row({ acctsessionid: "s1", acctinputoctets: 1_000n, acctsessiontime: 60 }),
      row({ acctsessionid: "s2", acctinputoctets: 2_000n, acctsessiontime: 60 }),
    ];

    const first = buildRollups(rows, [PERIOD]);
    const second = buildRollups(rows, [PERIOD]);

    // The rollup holds absolute totals for the window, not a delta, so
    // rolling the same rows up twice cannot double them.
    expect(second[0]!.inputOctets).toBe(first[0]!.inputOctets);
    expect(second[0]!.sessionSeconds).toBe(first[0]!.sessionSeconds);
  });
});

describe("sessionSecondsOf", () => {
  it("prefers the reported session time", () => {
    expect(
      sessionSecondsOf(
        row({
          acctsessiontime: 3600,
          starttime: new Date("2025-03-05T10:00:00Z"),
          stoptime: new Date("2025-03-05T10:10:00Z"),
        }),
      ),
    ).toBe(3600);
  });

  it("derives the duration from the timestamps when the NAS does not report it", () => {
    expect(
      sessionSecondsOf(
        row({
          acctsessiontime: 0,
          starttime: new Date("2025-03-05T10:00:00Z"),
          stoptime: new Date("2025-03-05T10:30:00Z"),
        }),
      ),
    ).toBe(1800);
  });

  it("is zero for a session that is still open", () => {
    expect(
      sessionSecondsOf(
        row({
          acctsessiontime: 0,
          starttime: new Date("2025-03-05T10:00:00Z"),
          stoptime: null,
        }),
      ),
    ).toBe(0);
  });
});

describe("periodFor", () => {
  it("matches the half-open window", () => {
    expect(periodFor(PERIOD_START, [PERIOD])).toEqual(PERIOD);
    expect(
      periodFor(new Date("2025-03-31T23:59:59Z"), [PERIOD]),
    ).toEqual(PERIOD);
    expect(periodFor(PERIOD_END, [PERIOD])).toBeNull();
  });
});

describe("groupByUsername", () => {
  it("keeps the rows of each username together", () => {
    const grouped = groupByUsername([
      row({ username: "acc0001" }),
      row({ username: "acc0002" }),
      row({ username: "acc0001" }),
    ]);

    expect(grouped.size).toBe(2);
    expect(grouped.get("acc0001")).toHaveLength(2);
    expect(grouped.get("acc0002")).toHaveLength(1);
  });
});

describe("planRollups", () => {
  const windows = [
    {
      subscriptionId: "sub-1",
      username: "acc0001",
      periods: [PERIOD],
    },
  ];

  it("attaches the subscription to every rollup it produces", () => {
    const plan = planRollups(
      [row({ acctinputoctets: 100n, acctsessiontime: 10 })],
      windows,
    );

    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]!.subscriptionId).toBe("sub-1");
    expect(plan.writes[0]!.username).toBe("acc0001");
    expect(plan.writes[0]!.inputOctets).toBe(100n);
    expect(plan.unmatchedRows).toBe(0);
  });

  it("never attributes a row to a username the tenant does not own", () => {
    const plan = planRollups(
      [
        row({ username: "somebody-else", acctinputoctets: 900n, acctsessiontime: 10 }),
        row({ username: "acc0001", acctinputoctets: 100n, acctsessiontime: 10 }),
      ],
      windows,
    );

    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]!.inputOctets).toBe(100n);
    expect(plan.unmatchedRows).toBe(1);
  });

  it("counts the rows that carried no usage", () => {
    const plan = planRollups(
      [
        row({
          acctinputoctets: 0n,
          acctoutputoctets: 0n,
          acctsessiontime: 0,
          stoptime: null,
        }),
      ],
      windows,
    );

    expect(plan.writes).toHaveLength(0);
    expect(plan.zeroUsageRows).toBe(1);
  });
});

describe("radiusDatabaseUrl", () => {
  it("is null when nothing is configured", () => {
    expect(radiusDatabaseUrl({})).toBeNull();
    expect(radiusDatabaseUrl({ RADIUS_DB_URL: "  " })).toBeNull();
  });

  it("reads the FreeRADIUS database URL from the environment", () => {
    expect(
      radiusDatabaseUrl({ RADIUS_DB_URL: "postgresql://radius@db/radius" }),
    ).toBe("postgresql://radius@db/radius");
  });

  it("accepts the alternative names operators use", () => {
    expect(
      radiusDatabaseUrl({ FREERADIUS_DATABASE_URL: "postgresql://a/b" }),
    ).toBe("postgresql://a/b");
    expect(
      radiusDatabaseUrl({ RADIUS_DATABASE_URL: "postgresql://a/b" }),
    ).toBe("postgresql://a/b");
  });
});

describe("persistRollups", () => {
  const write = (inputOctets: bigint, outputOctets: bigint): RollupWrite => ({
    subscriptionId: "sub-1",
    username: "acc0001",
    periodStart: PERIOD_START,
    periodEnd: PERIOD_END,
    inputOctets,
    outputOctets,
    sessionSeconds: 60,
    sessions: 1,
  });

  it("writes a rollup", async () => {
    const store = new FakeRollupStore();

    const written = await persistRollups(store, "tenant-1", [write(100n, 200n)]);

    expect(written).toBe(1);
    expect(store.rows.size).toBe(1);
    const stored = [...store.rows.values()][0]!;
    expect(stored.inputOctets).toBe(100n);
    expect(stored.outputOctets).toBe(200n);
    expect(stored.tenantId).toBe("tenant-1");
  });

  it("does not double-count when the same window is ingested again", async () => {
    const store = new FakeRollupStore();
    const rollups = [write(100n, 200n)];

    await persistRollups(store, "tenant-1", rollups);
    await persistRollups(store, "tenant-1", rollups);
    await persistRollups(store, "tenant-1", rollups);

    expect(store.rows.size).toBe(1);
    const stored = [...store.rows.values()][0]!;
    expect(stored.inputOctets).toBe(100n);
    expect(stored.outputOctets).toBe(200n);
    expect(stored.sessionSeconds).toBe(60);
  });

  it("replaces the stored totals rather than adding to them", async () => {
    const store = new FakeRollupStore();

    // A session that was still open when the first ingest ran.
    await persistRollups(store, "tenant-1", [write(100n, 200n)]);
    // The next ingest sees the same session with its final counters.
    await persistRollups(store, "tenant-1", [write(100n, 900n)]);

    const stored = [...store.rows.values()][0]!;
    expect(stored.outputOctets).toBe(900n);

    // The update branch sets the counters; it never increments them.
    const update = store.calls[store.calls.length - 1]!.update as {
      outputOctets: bigint;
    };
    expect(update.outputOctets).toBe(900n);
  });

  it("keeps one row per subscription and period", async () => {
    const store = new FakeRollupStore();

    await persistRollups(store, "tenant-1", [write(100n, 200n)]);
    await persistRollups(store, "tenant-1", [
      { ...write(100n, 200n), subscriptionId: "sub-2" },
    ]);
    await persistRollups(store, "tenant-1", [
      {
        ...write(100n, 200n),
        periodStart: new Date("2025-04-01T00:00:00Z"),
        periodEnd: new Date("2025-05-01T00:00:00Z"),
      },
    ]);

    expect(store.rows.size).toBe(3);
  });
});
