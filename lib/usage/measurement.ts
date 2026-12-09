/**
 * Shared measurement-state lookup for the fair-use board and enforcement.
 *
 * A synthetic session-start baseline is not a measurement. Only non-baseline
 * samples whose timestamp came from an actual counter update can establish
 * that a subscriber has been metered.
 *
 * The query returns one state per requested subscriber. It uses indexed
 * per-username lookups instead of fetching an arbitrary global number of
 * sample rows and grouping them in application memory. A high-volume
 * subscriber therefore cannot consume a 20,000-row cap and starve another
 * subscriber's freshness state.
 */

import { Prisma } from "@prisma/client";
import type { TenantClient } from "@/lib/db";
import { platformUsernameFor, radiusUsernameFor } from "@/lib/radius/username";

export type UsageAccountingSource = "radius" | "routeros";

export interface UsageMeasurementRequest {
  username: string;
  periodStart: Date;
}

export interface UsageMeasurementState {
  /** Latest actual counter observation in the current billing period. */
  latestSampleAt: Date | null;
  /** Latest actual counter observation on a session that is still open. */
  latestLiveSampleAt: Date | null;
  /** True when at least one session sample has not been marked ended. */
  hasLiveSession: boolean;
}

interface UsageMeasurementRow {
  username: string;
  latest_sample_at: Date | null;
  latest_live_sample_at: Date | null;
  has_live_session: boolean;
}

function later(left: Date | null, right: Date | null): Date | null {
  if (!left) return right;
  if (!right) return left;
  return right > left ? right : left;
}

/**
 * Read current-period measurement, active-session freshness and session
 * presence for each subscriber. Shared-RADIUS usernames are queried in both
 * their canonical platform form and their historical tenant-prefixed form.
 */
export async function loadUsageMeasurementState(
  tx: TenantClient,
  input: {
    tenantId: string;
    source: UsageAccountingSource;
    sharedRadius: boolean;
    requests: readonly UsageMeasurementRequest[];
    now?: Date;
    maxAgeMs?: number;
  },
): Promise<Map<string, UsageMeasurementState>> {
  const result = new Map<string, UsageMeasurementState>();
  if (input.requests.length === 0) return result;

  const platformUsernames = new Set(input.requests.map((request) => request.username));
  const requestsByRawUsername = new Map<string, UsageMeasurementRequest>();

  for (const request of input.requests) {
    requestsByRawUsername.set(request.username, request);
    if (input.source === "radius" && input.sharedRadius) {
      const namespaced = radiusUsernameFor(input.tenantId, request.username, true);
      requestsByRawUsername.set(namespaced, {
        username: namespaced,
        periodStart: request.periodStart,
      });
    }
  }

  const requests = [...requestsByRawUsername.values()];
  const staleBefore = new Date(
    (input.now ?? new Date()).getTime() - (input.maxAgeMs ?? 45 * 60 * 1000),
  );

  // Keep VALUES well below PostgreSQL's bind-parameter limit even for a
  // tenant with many thousands of subscribers.
  for (let offset = 0; offset < requests.length; offset += 500) {
    const chunk = requests.slice(offset, offset + 500);
    const values = chunk.map((request) =>
      Prisma.sql`(${request.username}, ${request.periodStart}::timestamptz)`,
    );

    const rows = await tx.$queryRaw<UsageMeasurementRow[]>(Prisma.sql`
      WITH requested(username, period_start) AS (
        VALUES ${Prisma.join(values)}
      )
      SELECT
        requested.username,
        (
          SELECT sample.sampled_at
          FROM usage_counter_samples sample
          WHERE sample.tenant_id = ${input.tenantId}::uuid
            AND sample.source = ${input.source}
            AND sample.username = requested.username
            AND sample.sampled_at >= requested.period_start
            AND sample.is_baseline = false
            AND sample.is_freshness_sample = true
          ORDER BY sample.sampled_at DESC
          LIMIT 1
        ) AS latest_sample_at,
        (
          SELECT sample.sampled_at
          FROM usage_counter_samples sample
          WHERE sample.tenant_id = ${input.tenantId}::uuid
            AND sample.source = ${input.source}
            AND sample.username = requested.username
            AND sample.session_ended_at IS NULL
            AND sample.sampled_at >= ${staleBefore}
            AND sample.is_baseline = false
            AND sample.is_freshness_sample = true
          ORDER BY sample.sampled_at DESC
          LIMIT 1
        ) AS latest_live_sample_at,
        EXISTS (
          SELECT 1
          FROM usage_counter_samples sample
          WHERE sample.tenant_id = ${input.tenantId}::uuid
            AND sample.source = ${input.source}
            AND sample.username = requested.username
            AND sample.session_ended_at IS NULL
        ) AS has_live_session
      FROM requested
    `);

    for (const row of rows) {
      const username =
        input.source === "radius" && input.sharedRadius
          ? platformUsernameFor(input.tenantId, row.username, true) ??
            (platformUsernames.has(row.username) ? row.username : null)
          : row.username;
      if (!username) continue;

      const current = result.get(username) ?? {
        latestSampleAt: null,
        latestLiveSampleAt: null,
        hasLiveSession: false,
      };
      current.latestSampleAt = later(current.latestSampleAt, row.latest_sample_at);
      current.latestLiveSampleAt = later(
        current.latestLiveSampleAt,
        row.latest_live_sample_at,
      );
      current.hasLiveSession ||= row.has_live_session;
      result.set(username, current);
    }
  }

  return result;
}
