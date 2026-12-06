/**
 * Usage rollups from FreeRADIUS accounting.
 *
 * FreeRADIUS writes one row per session into `radacct`. That table is the
 * only record of what a subscriber actually consumed, and the platform needs
 * it for two things: the usage screen, and the fair-use cap. This module
 * turns those rows into `usage_rollups` — one row per (subscription, billing
 * period) — and nothing else.
 *
 * The primary ingest path snapshots cumulative counters and uses
 * `planCounterSampleRollups` to calculate interval deltas. The older pure
 * `buildRollups` helper remains available for legacy callers, but new usage
 * ingestion must use sample history so sessions can cross billing boundaries
 * without assigning their entire lifetime to the start period.
 *
 * IDEMPOTENCE — the part that is easy to get wrong.
 *
 * A rollup is not a delta. `buildRollups` returns the ABSOLUTE totals for the
 * window, computed from every accounting row in it, and `persistRollups`
 * writes those totals over whatever is stored (an upsert that sets, never
 * increments). Re-running the ingest for the same window therefore rewrites
 * the same numbers instead of adding them a second time. An incremental
 * "add what is new since the last run" design would double-count every time
 * the job was retried, and a retried job is the normal case, not the
 * exception.
 *
 * Absolute totals also make late-arriving data correct rather than merely
 * tolerable: a session that is still open is counted with the octets it has
 * accumulated so far, and the next ingest replaces that figure with the
 * final one.
 *
 * BYTES ARE BIGINT. Octet counters are 64-bit in the RADIUS schema and a
 * month of traffic overflows a JS number's 2^53 byte precision, so every
 * octet field is a bigint from the wire to the database.
 */

import { PrismaClient } from "@prisma/client";
import { advancePeriod } from "@/lib/billing/proration";
import {
  allocateCounterHistory,
  type CounterSample,
} from "@/lib/usage/counter-samples";

/**
 * One row of the FreeRADIUS `radacct` table, normalised.
 *
 * The raw column set is nullable and mixes types; this is the shape the
 * arithmetic works with. Zero is used for "not recorded" rather than null,
 * because a missing counter and a zero counter mean the same thing here.
 */
export interface AccountingRow {
  acctsessionid: string;
  username: string;
  nasipaddress: string | null;
  starttime: Date;
  stoptime: Date | null;
  /** Last real interim accounting update; null when the NAS has not sent one. */
  acctupdatetime?: Date | null;
  acctinputoctets: bigint;
  acctoutputoctets: bigint;
  acctsessiontime: number;
  acctterminatecause: string | null;
}

/** A half-open window [periodStart, periodEnd). */
export interface UsagePeriod {
  periodStart: Date;
  periodEnd: Date;
}

/** The totals for one (username, period) pair. */
export interface RollupTotals {
  username: string;
  periodStart: Date;
  periodEnd: Date;
  inputOctets: bigint;
  outputOctets: bigint;
  sessionSeconds: number;
  /** How many accounting rows made up this rollup. */
  sessions: number;
  /** True when any part of the period was allocated across an observation gap. */
  estimated: boolean;
  /** True when a session ended without a final counter snapshot in this period. */
  incomplete: boolean;
}

/** A rollup that is ready to be written, with its subscription resolved. */
export interface RollupWrite extends RollupTotals {
  subscriptionId: string;
}

/**
 * A subscription and the periods its usage is rolled up into.
 *
 * The periods are the subscription's own billing periods, so a subscriber
 * is measured against the window they are billed for.
 */
export interface SubscriptionWindow {
  subscriptionId: string;
  username: string;
  periods: UsagePeriod[];
  /** The source selected by this subscription's resolved auth authority. */
  accountingSource?: "radius" | "routeros";
}

/**
 * Resolve the preceding usage window from the subscription's real billing
 * anchor. Month lengths vary, so subtracting the current period's millisecond
 * span is wrong for cycles anchored on the 29th, 30th or 31st.
 */
export function previousUsagePeriod(input: {
  cycleAnchor: Date;
  currentPeriodStart: Date;
  accessType: string;
  validityDays: number;
}): UsagePeriod | null {
  if (input.accessType === "hotspot") {
    const days = Math.max(1, input.validityDays);
    return {
      periodStart: new Date(input.currentPeriodStart.getTime() - days * 24 * 60 * 60 * 1000),
      periodEnd: input.currentPeriodStart,
    };
  }

  const previous = advancePeriod(
    input.cycleAnchor,
    "month",
    new Date(input.currentPeriodStart.getTime() - 1),
  );

  // The anchor itself is the start of the first paid period. Asking for a
  // period immediately before that instant resolves back to the first period,
  // not a preceding one. Returning null prevents counting that same window
  // twice in the first month.
  if (previous.end.getTime() > input.currentPeriodStart.getTime()) return null;

  return { periodStart: previous.start, periodEnd: previous.end };
}

/** What an ingest decided to write. */
export interface RollupPlan {
  writes: RollupWrite[];
  /** Rows for a username this tenant does not know. */
  unmatchedRows: number;
  /** Rows that carried no usage at all. */
  zeroUsageRows: number;
}

/**
 * The slice of a Prisma transaction client this module needs.
 *
 * Narrow on purpose: the writer takes this instead of the whole client, so
 * a test can hand it a fake and assert exactly what would be written to the
 * database without a PostgreSQL server.
 */
export interface UsageRollupStore {
  usageRollup: {
    upsert(args: {
      where: {
        subscriptionId_periodStart: {
          subscriptionId: string;
          periodStart: Date;
        };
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
        estimated: boolean;
        incomplete: boolean;
      };
      update: {
        username: string;
        periodEnd: Date;
        inputOctets: bigint;
        outputOctets: bigint;
        sessionSeconds: number;
        estimated: boolean;
        incomplete: boolean;
      };
    }): Promise<unknown>;
  };
}

// ---------------------------------------------------------------------------
// The pure half
// ---------------------------------------------------------------------------

/**
 * The seconds a session consumed.
 *
 * `acctsessiontime` is the authoritative figure, but FreeRADIUS leaves it at
 * zero on some NASes that do not report it. When that happens the duration
 * is derived from the timestamps, which are always present. A session that
 * is still open has no stop time and therefore no duration yet — it is
 * counted as zero seconds until it closes.
 */
export function sessionSecondsOf(row: AccountingRow): number {
  if (row.acctsessiontime > 0) return Math.floor(row.acctsessiontime);

  if (row.stoptime) {
    const seconds = Math.floor(
      (row.stoptime.getTime() - row.starttime.getTime()) / 1000,
    );
    return seconds > 0 ? seconds : 0;
  }

  return 0;
}

/**
 * The period a session belongs to.
 *
 * A session is attributed to the period in which it STARTED. FreeRADIUS
 * reports a session as one row with a start and a stop, so a session that
 * straddles a period boundary cannot be split without inventing numbers;
 * counting it wholly in the period it began in is the only honest choice.
 *
 * The first matching period wins, so the periods must be supplied in
 * chronological order.
 */
export function periodFor(
  startTime: Date,
  periods: readonly UsagePeriod[],
): UsagePeriod | null {
  const at = startTime.getTime();
  for (const period of periods) {
    if (
      at >= period.periodStart.getTime() &&
      at < period.periodEnd.getTime()
    ) {
      return period;
    }
  }
  return null;
}

/**
 * Build the rollups for a set of accounting rows.
 *
 * Rows are grouped by username and period, and the octets and session
 * seconds are summed. The result holds ABSOLUTE totals for the window —
 * not a delta — which is what makes re-running the ingest safe.
 *
 * A row with no octets and no session time is not usage: a subscriber who
 * authenticated and immediately disconnected has consumed nothing, and a
 * rollup for them would be a row of zeros that looks like a real reading.
 * Such rows are dropped, and a group that would end up entirely empty never
 * gets created.
 *
 * Rows that fall outside every supplied period are ignored — the caller
 * decides which windows it cares about.
 */
export function buildRollups(
  rows: readonly AccountingRow[],
  periods: readonly UsagePeriod[],
): RollupTotals[] {
  const buckets = new Map<string, RollupTotals>();

  for (const row of rows) {
    const period = periodFor(row.starttime, periods);
    if (!period) continue;

    const sessionSeconds = sessionSecondsOf(row);

    // No bytes and no time: not usage.
    if (row.acctinputoctets === 0n && row.acctoutputoctets === 0n && sessionSeconds === 0) {
      continue;
    }

    const key = `${row.username}\0${period.periodStart.toISOString()}`;
    const existing = buckets.get(key);

    if (existing) {
      existing.inputOctets += row.acctinputoctets;
      existing.outputOctets += row.acctoutputoctets;
      existing.sessionSeconds += sessionSeconds;
      existing.sessions += 1;
      continue;
    }

    buckets.set(key, {
      username: row.username,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      inputOctets: row.acctinputoctets,
      outputOctets: row.acctoutputoctets,
      sessionSeconds,
      sessions: 1,
      estimated: false,
      incomplete: false,
    });
  }

  return [...buckets.values()].sort((a, b) => {
    if (a.username !== b.username) return a.username < b.username ? -1 : 1;
    return a.periodStart.getTime() - b.periodStart.getTime();
  });
}

/** Group rows by the RADIUS username they belong to. */
export function groupByUsername(
  rows: readonly AccountingRow[],
): Map<string, AccountingRow[]> {
  const grouped = new Map<string, AccountingRow[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.username);
    if (bucket) {
      bucket.push(row);
      continue;
    }
    grouped.set(row.username, [row]);
  }
  return grouped;
}

/**
 * Turn accounting rows into the rollups to write.
 *
 * The rows are matched to a subscription by their RADIUS username, and
 * each subscription's own periods decide which rollup a session lands in.
 * Rows for a username nobody in this tenant owns are counted and dropped:
 * they belong to another subscriber, to a hotspot voucher, or to an
 * account that no longer exists, and attributing them to whoever happens
 * to have a similar name would be worse than losing them.
 */
export function planRollups(
  rows: readonly AccountingRow[],
  windows: readonly SubscriptionWindow[],
): RollupPlan {
  const byUsername = new Map(windows.map((w) => [w.username, w]));

  const writes: RollupWrite[] = [];
  let unmatchedRows = 0;
  let zeroUsageRows = 0;

  for (const [username, usernameRows] of groupByUsername(rows)) {
    const window = byUsername.get(username);
    if (!window) {
      unmatchedRows += usernameRows.length;
      continue;
    }

    const before = writes.length;
    for (const totals of buildRollups(usernameRows, window.periods)) {
      writes.push({ subscriptionId: window.subscriptionId, ...totals });
    }
    if (writes.length === before) zeroUsageRows += usernameRows.length;
  }

  return { writes, unmatchedRows, zeroUsageRows };
}

/**
 * Build rollups from timestamped cumulative-counter observations.
 *
 * Samples are grouped by their stable source key before deltas are calculated,
 * so concurrent sessions for the same username can never be subtracted from
 * one another. A session contributes once to each billing period it overlaps.
 */
export function planCounterSampleRollups(
  samples: readonly CounterSample[],
  windows: readonly SubscriptionWindow[],
): RollupPlan {
  const byUsername = new Map(windows.map((window) => [window.username, window]));
  const grouped = new Map<string, CounterSample[]>();

  for (const sample of samples) {
    const key = `${sample.source ?? "unknown"}:${sample.sourceKey}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(sample);
    grouped.set(key, bucket);
  }

  const totals = new Map<string, RollupWrite>();
  const sessionsByPeriod = new Map<string, Set<string>>();
  let unmatchedRows = 0;
  let zeroUsageRows = 0;
  const matchedUsernames = new Set<string>();

  for (const [sourceKey, history] of grouped) {
    const username = history[0]?.username ?? "";
    const window = byUsername.get(username);
    if (!window) {
      unmatchedRows += history.length;
      continue;
    }
    // A tenant may deliberately mix central RADIUS and local RouterOS
    // authentication. Never combine both sources for the same subscriber.
    const source = history[0]?.source;
    if (window.accountingSource && source && source !== window.accountingSource) continue;
    matchedUsernames.add(username);

    for (const delta of allocateCounterHistory(history, window.periods)) {
      const key = `${window.subscriptionId}\\0${delta.periodStart.toISOString()}`;
      const existing = totals.get(key);
      if (existing) {
        existing.inputOctets += delta.inputOctets;
        existing.outputOctets += delta.outputOctets;
        existing.sessionSeconds += Number(delta.sessionSeconds);
        existing.estimated ||= delta.estimated;
        existing.incomplete ||= delta.incomplete;
      } else {
        totals.set(key, {
          subscriptionId: window.subscriptionId,
          username,
          periodStart: delta.periodStart,
          periodEnd: delta.periodEnd,
          inputOctets: delta.inputOctets,
          outputOctets: delta.outputOctets,
          sessionSeconds: Number(delta.sessionSeconds),
          sessions: 0,
          estimated: delta.estimated,
          incomplete: delta.incomplete,
        });
      }
      const sessionSet = sessionsByPeriod.get(key) ?? new Set<string>();
      sessionSet.add(sourceKey);
      sessionsByPeriod.set(key, sessionSet);
    }

    // RouterOS can only report a session's last counters while it is active.
    // When a later complete poll no longer sees that session, the last sample
    // is marked incomplete and receives session_ended_at. There is no final
    // counter value to allocate, but the elapsed terminal interval must still
    // mark every overlapping billing period incomplete so policy cannot treat
    // the earlier observed total as a complete measurement.
    const terminal = [...history].sort(
      (a, b) => a.sampledAt.getTime() - b.sampledAt.getTime(),
    ).at(-1);
    const terminalEnd = terminal?.sessionEndedAt &&
      terminal.sessionEndedAt.getTime() > terminal.sampledAt.getTime()
      ? terminal.sessionEndedAt
      : terminal ? new Date(terminal.sampledAt.getTime() + 1) : null;
    if (terminal?.isIncomplete === true && terminalEnd) {
      for (const period of window.periods) {
        const overlapStart = Math.max(
          terminal.sampledAt.getTime(),
          period.periodStart.getTime(),
        );
        const overlapEnd = Math.min(
          terminalEnd.getTime(),
          period.periodEnd.getTime(),
        );
        if (overlapEnd <= overlapStart) continue;

        const key = `${window.subscriptionId}\\0${period.periodStart.toISOString()}`;
        const existing = totals.get(key);
        if (existing) {
          existing.estimated = true;
          existing.incomplete = true;
        } else {
          totals.set(key, {
            subscriptionId: window.subscriptionId,
            username,
            periodStart: period.periodStart,
            periodEnd: period.periodEnd,
            inputOctets: 0n,
            outputOctets: 0n,
            sessionSeconds: 0,
            sessions: 0,
            estimated: true,
            incomplete: true,
          });
        }
        const sessionSet = sessionsByPeriod.get(key) ?? new Set<string>();
        sessionSet.add(sourceKey);
        sessionsByPeriod.set(key, sessionSet);
      }
    }
  }

  for (const [key, total] of totals) {
    total.sessions = sessionsByPeriod.get(key)?.size ?? 0;
  }
  zeroUsageRows = [...matchedUsernames].filter((username) =>
    ![...totals.values()].some(
      (row) => row.username === username && !row.incomplete &&
        (row.inputOctets > 0n || row.outputOctets > 0n || row.sessionSeconds > 0),
    ),
  ).length;

  const writes = [...totals.values()].sort((a, b) => {
    if (a.username !== b.username) return a.username < b.username ? -1 : 1;
    return a.periodStart.getTime() - b.periodStart.getTime();
  });

  return { writes, unmatchedRows, zeroUsageRows };
}

/** Total bytes for a rollup. Bytes are bigint, never a number. */
export function totalBytes(totals: {
  inputOctets: bigint;
  outputOctets: bigint;
}): bigint {
  return totals.inputOctets + totals.outputOctets;
}

// ---------------------------------------------------------------------------
// The I/O half
// ---------------------------------------------------------------------------

/**
 * Write the rollups.
 *
 * This is an upsert on (subscriptionId, periodStart) — the unique key of
 * `usage_rollups` — and the update branch SETS the counters rather than
 * incrementing them. That is the whole idempotence story: the row is
 * replaced with the absolute totals for the window, so running the ingest
 * twice leaves exactly the same numbers behind.
 */
export async function persistRollups(
  store: UsageRollupStore,
  tenantId: string,
  rollups: readonly RollupWrite[],
): Promise<number> {
  for (const rollup of rollups) {
    await store.usageRollup.upsert({
      where: {
        subscriptionId_periodStart: {
          subscriptionId: rollup.subscriptionId,
          periodStart: rollup.periodStart,
        },
      },
      create: {
        tenantId,
        subscriptionId: rollup.subscriptionId,
        username: rollup.username,
        periodStart: rollup.periodStart,
        periodEnd: rollup.periodEnd,
        inputOctets: rollup.inputOctets,
        outputOctets: rollup.outputOctets,
        sessionSeconds: rollup.sessionSeconds,
        estimated: rollup.estimated,
        incomplete: rollup.incomplete,
      },
      update: {
        username: rollup.username,
        periodEnd: rollup.periodEnd,
        inputOctets: rollup.inputOctets,
        outputOctets: rollup.outputOctets,
        sessionSeconds: rollup.sessionSeconds,
        estimated: rollup.estimated,
        incomplete: rollup.incomplete,
      },
    });
  }

  return rollups.length;
}

/** A session that is currently open, as seen by the accounting table. */
export interface LiveSession {
  username: string;
  sessionId: string;
  nasIpAddress: string | null;
  startTime: Date;
}

/**
 * Where accounting rows come from.
 *
 * An interface rather than a concrete class so the handlers can be driven
 * with a fake in a test, and so an operator who keeps FreeRADIUS somewhere
 * else can point it at a different reader without touching the rollup maths.
 */
export interface AccountingSource {
  /** Every accounting row that started inside the window. */
  readRows(window: { from: Date; to: Date }): Promise<AccountingRow[]>;
  /** The open sessions for a username; a subscriber may have more than one. */
  findLiveSessions(username: string): Promise<LiveSession[]>;
  /** The most recent open session for a username, if there is one. */
  findLiveSession(username: string): Promise<LiveSession | null>;
}

/**
 * The FreeRADIUS database URL, or null when it is not configured.
 *
 * The platform does not embed FreeRADIUS — an ISP runs its own, and it may
 * live in a different database entirely. The connection string comes from
 * the environment and is never hard-coded.
 */
export function radiusDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw =
    env.RADIUS_DB_URL ?? env.FREERADIUS_DATABASE_URL ?? env.RADIUS_DATABASE_URL;

  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The raw shape of a `radacct` row, before normalisation. */
export interface RawAccountingRow {
  acctsessionid: string | null;
  username: string | null;
  nasipaddress: string | null;
  starttime: Date | string | null;
  stoptime: Date | string | null;
  acctupdatetime?: Date | string | null;
  acctinputoctets: bigint | number | string | null;
  acctoutputoctets: bigint | number | string | null;
  acctinputgigawords?: bigint | number | string | null;
  acctoutputgigawords?: bigint | number | string | null;
  acctsessiontime: number | string | null;
  acctterminatecause: string | null;
}

/** Coerce whatever the driver returned into a bigint. */
function toBigInt(value: bigint | number | string | null | undefined): bigint {
  if (value === null || value === undefined) return 0n;
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(Math.trunc(value));
  const trimmed = value.trim();
  if (trimmed === "") return 0n;
  try {
    return BigInt(trimmed);
  } catch {
    return 0n;
  }
}

/** Coerce whatever the driver returned into a number of seconds. */
function toSeconds(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Coerce a timestamp into a Date, or null when it is absent/unusable. */
function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Normalise a raw accounting row. Rows without a start time are dropped. */
export function normaliseAccountingRow(
  raw: RawAccountingRow,
): AccountingRow | null {
  const starttime = toDate(raw.starttime);
  if (!starttime) return null;

  return {
    acctsessionid: raw.acctsessionid ?? "",
    username: raw.username ?? "",
    nasipaddress: raw.nasipaddress ?? null,
    starttime,
    stoptime: toDate(raw.stoptime),
    acctupdatetime: toDate(raw.acctupdatetime),
    // FreeRADIUS stores 32-bit octet wrap counts separately. Reconstruct
    // the full 64-bit counters before taking deltas.
    acctinputoctets:
      (toBigInt(raw.acctinputgigawords) << 32n) + toBigInt(raw.acctinputoctets),
    acctoutputoctets:
      (toBigInt(raw.acctoutputgigawords) << 32n) + toBigInt(raw.acctoutputoctets),
    acctsessiontime: toSeconds(raw.acctsessiontime),
    acctterminatecause: raw.acctterminatecause ?? null,
  };
}

/**
 * The timestamp at which an accounting row's counters were actually observed.
 *
 * Poll time is deliberately not a fallback: polling an unchanged radacct row
 * does not make its counters newer. A stopped session has a final stop
 * timestamp; an active session needs a real interim-update timestamp.
 */
export function accountingObservationAt(
  row: Pick<AccountingRow, "starttime" | "stoptime" | "acctupdatetime">,
  sampledAt: Date,
): Date | null {
  const observedAt = row.stoptime ?? row.acctupdatetime ?? null;
  if (!observedAt) return null;
  if (
    observedAt.getTime() < row.starttime.getTime() ||
    observedAt.getTime() > sampledAt.getTime()
  ) return null;
  return observedAt;
}

/** True when the error is Postgres complaining about a missing column. */
function isMissingColumnError(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : String(error ?? "");
  return (
    message.includes("does not exist") &&
    (message.includes("column") || message.includes("relation"))
  );
}

/**
 * Read the accounting table of a FreeRADIUS database.
 *
 * The platform's own Prisma client is bound to the application database, so
 * a second client is created for the RADIUS database with a different
 * datasource URL. It is cached on `globalThis` — a client per ingest would
 * exhaust the Postgres connection pool, exactly as the application client
 * would.
 */
export class RadiusAccountingSource implements AccountingSource {
  constructor(private readonly client: PrismaClient) {}

  /**
   * Build a source for a RADIUS database URL.
   *
   * The client is cached per URL so repeated ingests reuse the pool.
   */
  static forUrl(url: string): RadiusAccountingSource {
    const cache = globalThis as unknown as {
      __radiusClients?: Map<string, PrismaClient>;
    };
    if (!cache.__radiusClients) cache.__radiusClients = new Map();

    let client = cache.__radiusClients.get(url);
    if (!client) {
      client = new PrismaClient({
        datasourceUrl: url,
        log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
      });
      cache.__radiusClients.set(url, client);
    }

    return new RadiusAccountingSource(client);
  }

  /**
   * Every accounting session that overlaps the requested window. Sessions
   * may have started before the window and still carry traffic into it.
   */
  async readRows(window: {
    from: Date;
    to: Date;
  }): Promise<AccountingRow[]> {
    const rows = await this.readAccountingRows(window.from, window.to);

    const out: AccountingRow[] = [];
    for (const raw of rows) {
      const row = normaliseAccountingRow(raw);
      if (row) out.push(row);
    }
    return out;
  }

  /** Every open session for a username, if the accounting table has any. */
  async findLiveSessions(username: string): Promise<LiveSession[]> {
    const rows = await this.readOpenSessionRows(username);

    return rows.map((raw) => ({
      username: raw.username ?? username,
      sessionId: raw.acctsessionid ?? "",
      nasIpAddress: raw.nasipaddress ?? null,
      startTime: toDate(raw.starttime) ?? new Date(0),
    }));
  }

  /** The most recent open session for a username, if there is one. */
  async findLiveSession(username: string): Promise<LiveSession | null> {
    const sessions = await this.findLiveSessions(username);
    return sessions[0] ?? null;
  }

  /**
   * The accounting sessions that overlap a window, in start order.
   *
   * The stock FreeRADIUS schema calls the timestamps `starttime` and
   * `stoptime`; some deployments use `acctstarttime` and `acctstoptime`.
   * The first query is tried, and only a missing-column error makes the
   * reader try the alternative names.
   *
   * A missing `radacct` table is NOT retried — that is a configuration
   * problem the operator has to fix, and it is reported as such.
   */
  private async readAccountingRows(
    from: Date,
    to: Date,
  ): Promise<RawAccountingRow[]> {
    const currentWithInterim = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress, starttime, stoptime,
             acctupdatetime, acctinputoctets, acctoutputoctets, acctinputgigawords,
             acctoutputgigawords, acctsessiontime, acctterminatecause
        FROM radacct
       WHERE starttime < ${to}
         AND (stoptime IS NULL OR stoptime >= ${from})
       ORDER BY starttime
    `;
    const legacyWithInterim = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress,
             acctstarttime AS starttime, acctstoptime AS stoptime,
             acctupdatetime, acctinputoctets, acctoutputoctets, acctinputgigawords,
             acctoutputgigawords, acctsessiontime, acctterminatecause
        FROM radacct
       WHERE acctstarttime < ${to}
         AND (acctstoptime IS NULL OR acctstoptime >= ${from})
       ORDER BY acctstarttime
    `;

    const currentInterimWithoutGigawords = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress, starttime, stoptime,
             acctupdatetime, acctinputoctets, acctoutputoctets,
             acctsessiontime, acctterminatecause
        FROM radacct
       WHERE starttime < ${to}
         AND (stoptime IS NULL OR stoptime >= ${from})
       ORDER BY starttime
    `;
    const legacyInterimWithoutGigawords = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress,
             acctstarttime AS starttime, acctstoptime AS stoptime,
             acctupdatetime, acctinputoctets, acctoutputoctets,
             acctsessiontime, acctterminatecause
        FROM radacct
       WHERE acctstarttime < ${to}
         AND (acctstoptime IS NULL OR acctstoptime >= ${from})
       ORDER BY acctstarttime
    `;

    const currentColumns = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress, starttime, stoptime,
             acctinputoctets, acctoutputoctets, acctinputgigawords,
             acctoutputgigawords, acctsessiontime, acctterminatecause
        FROM radacct
       WHERE starttime < ${to}
         AND (stoptime IS NULL OR stoptime >= ${from})
       ORDER BY starttime
    `;
    const legacyColumns = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress,
             acctstarttime AS starttime, acctstoptime AS stoptime,
             acctinputoctets, acctoutputoctets, acctinputgigawords,
             acctoutputgigawords, acctsessiontime, acctterminatecause
        FROM radacct
       WHERE acctstarttime < ${to}
         AND (acctstoptime IS NULL OR acctstoptime >= ${from})
       ORDER BY acctstarttime
    `;
    const currentWithoutGigawords = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress, starttime, stoptime,
             acctinputoctets, acctoutputoctets, acctsessiontime, acctterminatecause
        FROM radacct
       WHERE starttime < ${to}
         AND (stoptime IS NULL OR stoptime >= ${from})
       ORDER BY starttime
    `;
    const legacyWithoutGigawords = () => this.client.$queryRaw<RawAccountingRow[]>`
      SELECT acctsessionid, username, nasipaddress,
             acctstarttime AS starttime, acctstoptime AS stoptime,
             acctinputoctets, acctoutputoctets, acctsessiontime, acctterminatecause
        FROM radacct
       WHERE acctstarttime < ${to}
         AND (acctstoptime IS NULL OR acctstoptime >= ${from})
       ORDER BY acctstarttime
    `;

    try {
      return await currentWithInterim();
    } catch (currentInterimError) {
      if (!isMissingColumnError(currentInterimError)) throw currentInterimError;
    }
    try {
      return await legacyWithInterim();
    } catch (legacyInterimError) {
      if (!isMissingColumnError(legacyInterimError)) throw legacyInterimError;
    }
    try {
      return await currentInterimWithoutGigawords();
    } catch (currentInterimFallbackError) {
      if (!isMissingColumnError(currentInterimFallbackError)) throw currentInterimFallbackError;
    }
    try {
      return await legacyInterimWithoutGigawords();
    } catch (legacyInterimFallbackError) {
      if (!isMissingColumnError(legacyInterimFallbackError)) throw legacyInterimFallbackError;
    }
    try {
      return await currentColumns();
    } catch (currentError) {
      if (!isMissingColumnError(currentError)) throw currentError;
    }
    try {
      return await legacyColumns();
    } catch (legacyError) {
      if (!isMissingColumnError(legacyError)) throw legacyError;
    }
    try {
      return await currentWithoutGigawords();
    } catch (currentFallbackError) {
      if (!isMissingColumnError(currentFallbackError)) throw currentFallbackError;
    }
    return legacyWithoutGigawords();
  }

  /** The open session rows for a username, newest first. */
  private async readOpenSessionRows(
    username: string,
  ): Promise<RawAccountingRow[]> {
    try {
      return await this.client.$queryRaw<RawAccountingRow[]>`
        SELECT acctsessionid, username, nasipaddress, starttime, stoptime,
               acctinputoctets, acctoutputoctets, acctsessiontime, acctterminatecause
          FROM radacct
         WHERE username = ${username} AND stoptime IS NULL
         ORDER BY starttime DESC
      `;
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;

      return this.client.$queryRaw<RawAccountingRow[]>`
        SELECT acctsessionid, username, nasipaddress,
               acctstarttime AS starttime, acctstoptime AS stoptime,
               acctinputoctets, acctoutputoctets, acctsessiontime, acctterminatecause
          FROM radacct
         WHERE username = ${username} AND acctstoptime IS NULL
         ORDER BY acctstarttime DESC
      `;
    }
  }
}
