/**
 * The traffic side of the usage screen.
 *
 * WHY THIS IS NOT BUILT ON THE USAGE ROLLUPS
 *
 * `usage_rollups` is bucketed by BILLING PERIOD: one row per subscription
 * per period, holding the octets for the whole of that period. It is the
 * right shape for "is this subscriber over their cap", because the cap is
 * measured against the period they are billed for. It cannot answer "how
 * much did we move on Tuesday", because a Tuesday inside a monthly period
 * is not a bucket the rollups keep.
 *
 * So the daily series is built from `network_session_logs`, which records
 * each session with the moment it started. The two live side by side: the
 * rollups answer the cap, the session log answers the day, and the page
 * says which is which, because a reader who is told "30 days" and is then
 * shown a monthly bucket has been misled.
 *
 * A DAY WITH NO ROWS IS A DAY WITH NO SESSIONS
 *
 * Within a window that has sessions in it, a missing day is a day nothing
 * happened on. But a window with NO sessions at all is not thirty quiet
 * days — it is a log that has not been written to. The two are told apart
 * here, and the page is told which one it is looking at, because a chart
 * of thirty zeros is the most convincing way to report nothing.
 *
 * WHY THE BYTES STAY BIGINT
 *
 * The analytics page reads the same table for its charts, where the figures
 * are chart geometry and a float is unavoidable. Here the figures are read
 * as amounts — what a subscriber used, what an allowance is worth — and a
 * float would quietly lose the last bytes of a busy month. So the counters
 * come out of the database as bigint and only become numbers on their way
 * into a chart, where they are pixels.
 */

import { withTenant } from "@/lib/db";

// ---------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------

/** One day of the series. */
export interface TrafficDay {
  /** The UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  /** The short label under the axis: "12 Nov". */
  label: string;
  sessions: number;
  bytesIn: bigint;
  bytesOut: bigint;
  seconds: bigint;
}

/** One access type, over the window. */
export interface AccessTypeTraffic {
  accessType: string;
  sessions: number;
  bytesIn: bigint;
  bytesOut: bigint;
  seconds: bigint;
}

export interface TrafficBoard {
  days: TrafficDay[];
  /** The window's totals, split by access type. */
  byAccessType: AccessTypeTraffic[];
  /** The sessions the log still shows as open, split by access type. */
  live: AccessTypeTraffic[];
  /** False when the log holds nothing at all in the window. */
  recorded: boolean;
  /** How many days the window covers. */
  windowDays: number;
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------

/**
 * The label under a day on the axis.
 *
 * The day is a plain calendar date, so it is read in UTC rather than in the
 * server's timezone: a label that says the 1st when the chart's bar is on
 * the 2nd is worse than no label at all.
 */
function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/**
 * The series, the split and the live sessions.
 *
 * The day boundaries are computed by the database rather than here, because
 * the day a session belongs to is a question about the data, not about the
 * clock of whichever machine rendered the page. The buckets are UTC days,
 * which is the same boundary the analytics page uses, so a subscriber
 * comparing the two screens is comparing the same days.
 *
 * `offsetDays` moves the whole window backwards, which is how the previous
 * window is read for the comparison: the same thirty days, ending thirty
 * days earlier, rather than a differently-shaped question.
 */
export async function loadTraffic(
  tenantId: string,
  days = 30,
  offsetDays = 0,
): Promise<TrafficBoard> {
  const span = Math.max(1, Math.floor(days));
  const offset = Math.max(0, Math.floor(offsetDays));

  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        day: string;
        sessions: bigint;
        bytes_in: bigint;
        bytes_out: bigint;
        seconds: bigint;
      }>
    >`
      WITH bounds AS (
        SELECT
          date_trunc('day', now() AT TIME ZONE 'UTC')
            - make_interval(days => ${offset}::int)
            - make_interval(days => ${span - 1}::int) AS start_utc,
          date_trunc('day', now() AT TIME ZONE 'UTC')
            - make_interval(days => ${offset}::int) AS end_utc
      ),
      days AS (
        SELECT generate_series(b.start_utc, b.end_utc, interval '1 day') AS bucket
          FROM bounds b
      ),
      agg AS (
        SELECT
          date_trunc('day', started_at AT TIME ZONE 'UTC') AS bucket,
          COUNT(*)::bigint AS sessions,
          COALESCE(SUM(bytes_in), 0)::bigint AS bytes_in,
          COALESCE(SUM(bytes_out), 0)::bigint AS bytes_out,
          COALESCE(SUM(seconds), 0)::bigint AS seconds
        FROM network_session_logs, bounds b
        WHERE started_at >= (b.start_utc) AT TIME ZONE 'UTC'
          AND started_at < (b.end_utc + interval '1 day') AT TIME ZONE 'UTC'
        GROUP BY 1
      )
      SELECT
        to_char(d.bucket, 'YYYY-MM-DD') AS day,
        COALESCE(a.sessions, 0)::bigint AS sessions,
        COALESCE(a.bytes_in, 0)::bigint AS bytes_in,
        COALESCE(a.bytes_out, 0)::bigint AS bytes_out,
        COALESCE(a.seconds, 0)::bigint AS seconds
      FROM days d
      LEFT JOIN agg a ON a.bucket = d.bucket
      ORDER BY d.bucket ASC
    `;

    const byAccessType = await tx.$queryRaw<
      Array<{
        access_type: string;
        sessions: bigint;
        bytes_in: bigint;
        bytes_out: bigint;
        seconds: bigint;
      }>
    >`
      WITH bounds AS (
        SELECT
          date_trunc('day', now() AT TIME ZONE 'UTC')
            - make_interval(days => ${offset}::int)
            - make_interval(days => ${span - 1}::int) AS start_utc,
          date_trunc('day', now() AT TIME ZONE 'UTC')
            - make_interval(days => ${offset}::int) AS end_utc
      )
      SELECT
        access_type,
        COUNT(*)::bigint AS sessions,
        COALESCE(SUM(bytes_in), 0)::bigint AS bytes_in,
        COALESCE(SUM(bytes_out), 0)::bigint AS bytes_out,
        COALESCE(SUM(seconds), 0)::bigint AS seconds
      FROM network_session_logs, bounds b
      WHERE started_at >= (b.start_utc) AT TIME ZONE 'UTC'
        AND started_at < (b.end_utc + interval '1 day') AT TIME ZONE 'UTC'
      GROUP BY access_type
      ORDER BY access_type ASC
    `;

    // The sessions the log still shows as open.
    //
    // A session is closed by the collector when it sees the session end. A
    // session that ended while the collector was not looking stays open in
    // the log, so this is "the sessions the log still shows", not a
    // guaranteed count of who is on the network at this instant.
    const live = await tx.networkSessionLog.groupBy({
      by: ["accessType"],
      where: { endedAt: null },
      _count: { _all: true },
      _sum: { bytesIn: true, bytesOut: true, seconds: true },
    });

    const series: TrafficDay[] = rows.map((row) => ({
      day: row.day,
      label: dayLabel(row.day),
      sessions: Number(row.sessions),
      bytesIn: row.bytes_in,
      bytesOut: row.bytes_out,
      seconds: row.seconds,
    }));

    return {
      days: series,
      byAccessType: byAccessType.map((row) => ({
        accessType: row.access_type,
        sessions: Number(row.sessions),
        bytesIn: row.bytes_in,
        bytesOut: row.bytes_out,
        seconds: row.seconds,
      })),
      live: live.map((row) => ({
        accessType: row.accessType,
        sessions: row._count._all,
        bytesIn: row._sum.bytesIn ?? 0n,
        bytesOut: row._sum.bytesOut ?? 0n,
        seconds: row._sum.seconds ?? 0n,
      })),
      recorded: byAccessType.length > 0,
      windowDays: span,
    };
  });
}
