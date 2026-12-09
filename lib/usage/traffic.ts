/**
 * Daily traffic analytics from timestamped cumulative counter samples.
 *
 * network_session_logs is a session snapshot: bytes_in and bytes_out are
 * overwritten with the latest cumulative counters on each poll. Grouping
 * those values by started_at assigns a multi-day session's entire lifetime
 * traffic to its start day. It is suitable for session inventory, not daily
 * traffic accounting.
 *
 * usage_counter_samples is the source for daily byte deltas. We read the
 * last sample before the window, every sample in the window, and the first
 * sample after it for each source key. Consecutive counters are differenced
 * and each observed interval is apportioned across UTC days. The allocation
 * conserves integer bytes when the full interval is covered; intervals that
 * cross the chart boundary, cross a day boundary, contain a reset, or have
 * incomplete/stale observations are marked estimated.
 *
 * The configured accounting source is authoritative: FreeRADIUS when the
 * tenant has a RADIUS database, otherwise RouterOS samples. The two sources
 * are never added together.
 */

import { withTenant } from "@/lib/db";
import { resolveRadiusTarget } from "@/lib/radius/database";

// ---------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------

/** One UTC day of traffic. */
export interface TrafficDay {
  day: string;
  label: string;
  /** Sessions whose start timestamp falls on this day. */
  sessions: number;
  bytesIn: bigint;
  bytesOut: bigint;
  seconds: bigint;
  /** True when any contributing counter interval needed estimation. */
  estimated: boolean;
}

/** One access type, over the requested window. */
export interface AccessTypeTraffic {
  accessType: string;
  sessions: number;
  bytesIn: bigint;
  bytesOut: bigint;
  seconds: bigint;
  estimated: boolean;
}

export interface TrafficBoard {
  days: TrafficDay[];
  byAccessType: AccessTypeTraffic[];
  /** Sessions the session log still shows as open; not a live router query. */
  live: AccessTypeTraffic[];
  /** Whether any sessions or counter observations were recorded in the window. */
  recorded: boolean;
  /** Whether the selected accounting source produced counter intervals. */
  measured: boolean;
  /** Number of days with at least one estimated contribution. */
  estimatedDays: number;
  /** Newest actual counter observation represented in the chart. */
  lastObservedAt: Date | null;
  windowDays: number;
}

// ---------------------------------------------------------------------------
// UTC window
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function utcWindow(now: Date, span: number, offset: number) {
  const end = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() - offset + 1,
  ));
  const start = new Date(end.getTime() - span * DAY_MS);
  const days = Array.from({ length: span }, (_, index) => {
    const at = new Date(start.getTime() + index * DAY_MS);
    const day = at.toISOString().slice(0, 10);
    return {
      at,
      day,
      label: dayLabel(day),
    };
  });

  return { start, end, days };
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

export async function loadTraffic(
  tenantId: string,
  days = 30,
  offsetDays = 0,
): Promise<TrafficBoard> {
  const span = Math.max(1, Math.floor(days));
  const offset = Math.max(0, Math.floor(offsetDays));
  const window = utcWindow(new Date(), span, offset);
  const radiusTarget = await resolveRadiusTarget(tenantId);
  const source = radiusTarget.url ? "radius" : "routeros";

  return withTenant(tenantId, async (tx) => {
    // Counter samples are cumulative observations. The surrounding sample
    // on either side of the chart window is needed to calculate the exact
    // portion of an interval that overlaps the requested days.
    //
    // Allocation is performed in PostgreSQL so a large ISP does not transfer
    // millions of raw 15-minute samples into a serverless function merely to
    // draw a 30-day chart. Numeric arithmetic preserves integer byte totals.
    const usageRows = await tx.$queryRaw<
      Array<{
        day: string;
        access_type: string;
        bytes_in: bigint;
        bytes_out: bigint;
        seconds: bigint;
        estimated: boolean;
        last_observed_at: Date;
      }>
    >`
      WITH bounds AS (
        SELECT
          ${window.start}::timestamptz AS start_at,
          ${window.end}::timestamptz AS end_at
      ),
      days AS (
        SELECT generate_series(
          b.start_at,
          b.end_at - interval '1 day',
          interval '1 day'
        ) AS bucket
        FROM bounds b
      ),
      prior AS (
        SELECT DISTINCT ON (source_key)
          source_key, username, session_key, session_started_at, sampled_at,
          input_octets, output_octets, session_seconds,
          is_baseline, is_incomplete, is_freshness_sample
        FROM usage_counter_samples, bounds b
        WHERE tenant_id = ${tenantId}::uuid
          AND source = ${source}
          AND sampled_at < b.start_at
          AND (session_ended_at IS NULL OR session_ended_at >= b.start_at)
        ORDER BY source_key, sampled_at DESC
      ),
      inside_window AS (
        SELECT
          source_key, username, session_key, session_started_at, sampled_at,
          input_octets, output_octets, session_seconds,
          is_baseline, is_incomplete, is_freshness_sample
        FROM usage_counter_samples, bounds b
        WHERE tenant_id = ${tenantId}::uuid
          AND source = ${source}
          AND sampled_at >= b.start_at
          AND sampled_at < b.end_at
          AND (session_ended_at IS NULL OR sampled_at <= session_ended_at)
      ),
      candidate_keys AS (
        SELECT source_key FROM prior
        UNION
        SELECT source_key FROM inside_window
      ),
      next_sample AS (
        SELECT next_row.*
        FROM candidate_keys candidate
        CROSS JOIN bounds b
        CROSS JOIN LATERAL (
          SELECT
            source_key, username, session_key, session_started_at, sampled_at,
            input_octets, output_octets, session_seconds,
            is_baseline, is_incomplete, is_freshness_sample
          FROM usage_counter_samples
          WHERE tenant_id = ${tenantId}::uuid
            AND source = ${source}
            AND source_key = candidate.source_key
            AND sampled_at >= b.end_at
            AND (session_ended_at IS NULL OR sampled_at <= session_ended_at)
          ORDER BY sampled_at ASC
          LIMIT 1
        ) next_row
      ),
      samples AS (
        SELECT * FROM prior
        UNION ALL
        SELECT * FROM inside_window
        UNION ALL
        SELECT * FROM next_sample
      ),
      sequenced AS (
        SELECT
          samples.*,
          lag(sampled_at) OVER (
            PARTITION BY source_key ORDER BY sampled_at
          ) AS previous_at,
          lag(input_octets) OVER (
            PARTITION BY source_key ORDER BY sampled_at
          ) AS previous_input,
          lag(output_octets) OVER (
            PARTITION BY source_key ORDER BY sampled_at
          ) AS previous_output,
          lag(session_seconds) OVER (
            PARTITION BY source_key ORDER BY sampled_at
          ) AS previous_seconds,
          lag(is_baseline) OVER (
            PARTITION BY source_key ORDER BY sampled_at
          ) AS previous_is_baseline,
          lag(is_freshness_sample) OVER (
            PARTITION BY source_key ORDER BY sampled_at
          ) AS previous_is_freshness_sample
        FROM samples
      ),
      intervals AS (
        SELECT
          *,
          floor(extract(epoch FROM (sampled_at - previous_at)) * 1000000)::numeric
            AS duration_us,
          CASE
            WHEN input_octets >= previous_input THEN input_octets - previous_input
            ELSE input_octets
          END AS delta_input,
          CASE
            WHEN output_octets >= previous_output THEN output_octets - previous_output
            ELSE output_octets
          END AS delta_output,
          CASE
            WHEN session_seconds >= previous_seconds THEN session_seconds - previous_seconds
            ELSE session_seconds
          END AS delta_seconds,
          (
            input_octets < previous_input
            OR output_octets < previous_output
            OR session_seconds < previous_seconds
          ) AS counter_reset
        FROM sequenced
        WHERE previous_at IS NOT NULL
          AND sampled_at > previous_at
      ),
      interval_overlaps AS (
        SELECT
          i.*,
          d.bucket,
          floor(extract(epoch FROM (
            least(i.sampled_at, d.bucket + interval '1 day')
            - greatest(i.previous_at, d.bucket)
          )) * 1000000)::numeric AS overlap_us
        FROM intervals i
        JOIN days d
          ON i.previous_at < d.bucket + interval '1 day'
         AND i.sampled_at > d.bucket
      ),
      weighted AS (
        SELECT
          *,
          sum(overlap_us) OVER (
            PARTITION BY source_key, sampled_at
          ) AS covered_us,
          count(*) OVER (
            PARTITION BY source_key, sampled_at
          ) AS overlap_count,
          row_number() OVER (
            PARTITION BY source_key, sampled_at ORDER BY bucket
          ) AS overlap_number,
          sum(floor(delta_input::numeric * overlap_us / nullif(duration_us, 0))) OVER (
            PARTITION BY source_key, sampled_at
          ) AS floor_input_sum,
          sum(floor(delta_output::numeric * overlap_us / nullif(duration_us, 0))) OVER (
            PARTITION BY source_key, sampled_at
          ) AS floor_output_sum,
          sum(floor(delta_seconds::numeric * overlap_us / nullif(duration_us, 0))) OVER (
            PARTITION BY source_key, sampled_at
          ) AS floor_seconds_sum
        FROM interval_overlaps
        WHERE overlap_us > 0
      ),
      allocated AS (
        SELECT
          bucket,
          sampled_at,
          username,
          CASE
            WHEN covered_us = duration_us AND overlap_number = overlap_count
              THEN delta_input::numeric
                - (floor_input_sum - floor(delta_input::numeric * overlap_us / duration_us))
            ELSE floor(delta_input::numeric * overlap_us / duration_us)
          END AS bytes_in,
          CASE
            WHEN covered_us = duration_us AND overlap_number = overlap_count
              THEN delta_output::numeric
                - (floor_output_sum - floor(delta_output::numeric * overlap_us / duration_us))
            ELSE floor(delta_output::numeric * overlap_us / duration_us)
          END AS bytes_out,
          CASE
            WHEN covered_us = duration_us AND overlap_number = overlap_count
              THEN delta_seconds::numeric
                - (floor_seconds_sum - floor(delta_seconds::numeric * overlap_us / duration_us))
            ELSE floor(delta_seconds::numeric * overlap_us / duration_us)
          END AS seconds,
          (
            overlap_count > 1
            OR covered_us < duration_us
            OR counter_reset
            OR is_incomplete
            OR (NOT previous_is_baseline AND NOT previous_is_freshness_sample)
            OR (NOT is_baseline AND NOT is_freshness_sample)
          ) AS estimated
        FROM weighted
      ),
      classified AS (
        SELECT
          a.*,
          coalesce(sub.access_type, voucher.access_type, 'unknown') AS access_type
        FROM allocated a
        LEFT JOIN LATERAL (
          SELECT access_type
          FROM subscriptions
          WHERE tenant_id = ${tenantId}::uuid
            AND radius_username = a.username
          LIMIT 1
        ) sub ON true
        LEFT JOIN LATERAL (
          SELECT access_type
          FROM vouchers
          WHERE tenant_id = ${tenantId}::uuid
            AND radius_username = a.username
          LIMIT 1
        ) voucher ON true
      )
      SELECT
        to_char(bucket AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        access_type,
        sum(bytes_in)::bigint AS bytes_in,
        sum(bytes_out)::bigint AS bytes_out,
        sum(seconds)::bigint AS seconds,
        bool_or(estimated) AS estimated,
        max(sampled_at) AS last_observed_at
      FROM classified
      GROUP BY bucket, access_type
      ORDER BY bucket, access_type
    `;

    // Session counts remain counts of session starts. They are not traffic
    // deltas and therefore continue to come from the session inventory.
    const sessionRows = await tx.$queryRaw<
      Array<{ day: string; access_type: string; sessions: bigint }>
    >`
      SELECT
        to_char(date_trunc('day', started_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
        access_type,
        count(*)::bigint AS sessions
      FROM network_session_logs
      WHERE tenant_id = ${tenantId}::uuid
        AND started_at >= ${window.start}
        AND started_at < ${window.end}
      GROUP BY 1, 2
      ORDER BY 1, 2
    `;

    // This is deliberately described as the sessions the log still shows
    // open. It is not a real-time router query and can lag a failed poll.
    const live = await tx.networkSessionLog.groupBy({
      by: ["accessType"],
      where: { tenantId, endedAt: null },
      _count: { _all: true },
      _sum: { bytesIn: true, bytesOut: true, seconds: true },
    });

    const byDay = new Map<string, TrafficDay>(
      window.days.map((day) => [
        day.day,
        {
          day: day.day,
          label: day.label,
          sessions: 0,
          bytesIn: 0n,
          bytesOut: 0n,
          seconds: 0n,
          estimated: false,
        },
      ]),
    );
    const byAccessType = new Map<string, AccessTypeTraffic>();

    const accessRow = (accessType: string): AccessTypeTraffic => {
      let row = byAccessType.get(accessType);
      if (!row) {
        row = {
          accessType,
          sessions: 0,
          bytesIn: 0n,
          bytesOut: 0n,
          seconds: 0n,
          estimated: false,
        };
        byAccessType.set(accessType, row);
      }
      return row;
    };

    for (const row of usageRows) {
      const day = byDay.get(row.day);
      if (day) {
        day.bytesIn += row.bytes_in;
        day.bytesOut += row.bytes_out;
        day.seconds += row.seconds;
        day.estimated ||= row.estimated;
      }

      const access = accessRow(row.access_type);
      access.bytesIn += row.bytes_in;
      access.bytesOut += row.bytes_out;
      access.seconds += row.seconds;
      access.estimated ||= row.estimated;
    }

    for (const row of sessionRows) {
      const day = byDay.get(row.day);
      if (day) day.sessions += Number(row.sessions);
      accessRow(row.access_type).sessions += Number(row.sessions);
    }

    const series = [...byDay.values()];
    const accessTypes = [...byAccessType.values()].sort((a, b) =>
      a.accessType.localeCompare(b.accessType),
    );

    return {
      days: series,
      byAccessType: accessTypes,
      live: live.map((row) => ({
        accessType: row.accessType,
        sessions: row._count._all,
        bytesIn: row._sum.bytesIn ?? 0n,
        bytesOut: row._sum.bytesOut ?? 0n,
        seconds: row._sum.seconds ?? 0n,
        estimated: false,
      })),
      recorded: usageRows.length > 0 || sessionRows.length > 0,
      measured: usageRows.length > 0,
      estimatedDays: series.filter((day) => day.estimated).length,
      lastObservedAt: usageRows.reduce<Date | null>(
        (latest, row) => !latest || row.last_observed_at > latest ? row.last_observed_at : latest,
        null,
      ),
      windowDays: span,
    };
  });
}
