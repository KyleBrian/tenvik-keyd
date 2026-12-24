/**
 * Usage and fair-use job handlers.
 *
 * Two jobs:
 *
 *   - `ingest_usage` snapshots FreeRADIUS accounting and consumes the
 *     timestamped RouterOS samples, then rolls counter deltas into
 *     `usage_rollups`. It is idempotent: reprocessing samples replaces
 *     absolute period totals rather than incrementing them.
 *   - `fup_enforce` finds the subscriptions that are over their fair-use
 *     cap and pushes a throttle to the live session with CoA.
 *
 * The FreeRADIUS database is NOT the application database. An ISP runs its
 * own FreeRADIUS, and it is configured through RADIUS_DB_URL. When that is
 * missing, the ingest does not quietly write nothing and report success —
 * it marks the job failed and says why, because a silent zero is the
 * failure mode that hides for a month: the usage screen stays empty and
 * nobody notices until the revenue is wrong.
 *
 * CoA packet framing, authenticators and response validation are shared
 * with the billing disconnect path; this module supplies the vendor policy
 * attributes selected by the fair-use resolver.
 */

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { withTenant, type TenantClient } from "@/lib/db";
import { DEFAULT_FAIR_USE, readFairUseSettings } from "@/lib/settings";
import { accountingSourceForSubscription } from "@/lib/network/access-policy";
import { nasTargetsFrom, type NasTarget } from "@/lib/network/nas";
import {
  buildDynamicAuthorizationRequest,
  radiusIpv4Attribute,
  RADIUS_COA_REQUEST,
  sendDynamicAuthorizationRequest,
  type DynamicAuthorizationAttribute,
  type DynamicAuthorizationRequest,
} from "@/lib/network/radius-dynamic-authorization";
import { registerJobHandler } from "@/lib/worker/registry";
import { resolveRadiusTarget } from "@/lib/radius/database";
import { platformUsernameFor, radiusUsernameFor, tenantPrefix } from "@/lib/radius/username";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient, type RouterOsReply } from "@/lib/network/routeros";
import { recordRouterSessionSnapshots } from "@/lib/network/session-log";
import { ConnectorStoredQueueCleanupResultSchema, ConnectorStoredQueueResultSchema, ConnectorStoredSessionResultSchema } from "@/lib/network/connector/protocol";
import { profileNameFor } from "@/lib/network/mikrotik-profiles";
import {
  hasFastTrackDegradation,
  mergeFastTrackDegradation,
} from "@/lib/worker/fair-use-state";
import { hasActiveFastTrackRule, maxLimitString } from "@/lib/network/queues";
import {
  collectLocalFupTargets,
  isLocalFupQueueForSubscription,
  localFupQueueComment,
  localFupQueueName,
  localFupQueueOwner,
} from "@/lib/usage/local-fup";
import { projectPlanToAttributes } from "@/lib/radius/provisioner";
import type { JobContext, JobResult } from "@/lib/worker/types";
import type { CounterSample } from "@/lib/usage/counter-samples";
import { loadUsageMeasurementState } from "@/lib/usage/measurement";
import {
  persistRollups,
  planCounterSampleRollups,
  previousUsagePeriod,
  RadiusAccountingSource,
  totalBytes,
  accountingObservationAt,
  type AccountingRow,
  type SubscriptionWindow,
  type UsagePeriod,
} from "@/lib/usage/rollup";
import {
  capBytesForPlan,
  coaRestoreFromPlan,
  coaThrottleFromDecision,
  evaluateFup,
  resolveFairUsePolicy,
  isUsageMeasurementFresh,
  shouldPauseFairUseEnforcement,
  sessionsNeedingCoa,
  throttleRatesFor,
  usedBytesForPeriod,
  vendorOf,
  type CoaThrottle,
} from "@/lib/usage/fup";

export const INGEST_USAGE_JOB = "ingest_usage";
export const FUP_ENFORCE_JOB = "fup_enforce";

/** How long a CoA waits for an answer before it is given up on. */
const COA_TIMEOUT_MS = 3000;

/**
 * How far back the ingest looks for sessions.
 *
 * Two billing periods by default: the current one, and the one before it —
 * a session that started in the previous period and closed during this one
 * is only counted when the previous period is recomputed.
 */
const DEFAULT_LOOKBACK_DAYS = 62;

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// ingest_usage
// ---------------------------------------------------------------------------

/**
 * Read the accounting table and roll it up.
 *
 * The window is derived from each tenant's billing periods. Cumulative
 * RouterOS and FreeRADIUS counters are sampled over time, converted to
 * deltas, and allocated to the billing periods they overlap. Boundary
 * allocations and first-observation baselines are explicitly marked estimated.
 */
export async function ingestUsage(ctx: JobContext): Promise<JobResult> {
  const now = new Date();
  const lookbackDays = envInt("USAGE_LOOKBACK_DAYS", DEFAULT_LOOKBACK_DAYS);
  const windowFrom = new Date(now.getTime() - lookbackDays * DAY_MS);

  let radiusTarget: Awaited<ReturnType<typeof resolveRadiusTarget>>;
  try {
    radiusTarget = await resolveRadiusTarget(ctx.tenantId);
  } catch (error) {
    return degrade(
      ctx,
      `ingest_usage: could not resolve the tenant's accounting source: ${message(error)}`,
    );
  }
  const url = radiusTarget.url;

  let windows: SubscriptionWindow[];
  try {
    windows = await loadSubscriptionWindows(ctx.tenantId, windowFrom, now, Boolean(url));
  } catch (error) {
    return degrade(
      ctx,
      `ingest_usage: could not read the subscriptions of tenant ${ctx.tenantId}: ${message(error)}`,
    );
  }

  if (windows.length === 0) {
    // There is no usage to roll up, but enforcement still has work to do:
    // its RouterOS orphan sweep removes throttles left behind by deleted
    // subscriptions. Queue it even when the tenant has no billing windows.
    try {
      await withTenant(ctx.tenantId, (tx) =>
        enqueueFupEnforcement(tx, ctx.tenantId, now),
      );
    } catch (error) {
      return degrade(
        ctx,
        `ingest_usage: the empty-window fair-use cleanup could not be queued: ${message(error)}`,
      );
    }

    return {
      ok: true,
      detail:
        "ingest_usage: no subscriptions have a billing period in the lookback " +
        "window; no usage was rolled up and fair-use cleanup was queued.",
    };
  }

  const radiusRequired = windows.some((window) => window.accountingSource === "radius");
  const routerOsRequired = windows.some((window) => window.accountingSource === "routeros");
  const sourceName = [
    ...(radiusRequired ? ["FreeRADIUS accounting"] : []),
    ...(routerOsRequired ? ["RouterOS session snapshots"] : []),
  ].join(" and ") || "no accounting source";

  const from = windows.reduce(
    (earliest, w) =>
      w.periods[0]!.periodStart < earliest ? w.periods[0]!.periodStart : earliest,
    windows[0]!.periods[0]!.periodStart,
  );

  let connectorSnapshots = {
    queued: 0,
    processed: 0,
    offline: 0,
    failed: 0,
  };
  if (routerOsRequired) {
    try {
      connectorSnapshots = await syncConnectorSessionSnapshots(ctx.tenantId, now);
    } catch (error) {
      return degrade(
        ctx,
        `ingest_usage: remote RouterOS session snapshots could not be reconciled: ${message(error)}`,
      );
    }
  }

  let sourceRowsRead = 0;
  let radiusRowsWithoutInterim = 0;
  try {
    if (radiusRequired && url) {
      const rows = await RadiusAccountingSource.forUrl(url).readRows({ from, to: now });
      sourceRowsRead = rows.length;
      radiusRowsWithoutInterim = await persistRadiusCounterSamples(
        ctx.tenantId,
        rows,
        now,
        radiusTarget.shared,
      );
    } else if (radiusRequired && !url) {
      return degrade(ctx, "ingest_usage: a subscription explicitly requires FreeRADIUS accounting, but no RADIUS database is configured.");
    }
  } catch (error) {
    return degrade(
      ctx,
      `ingest_usage: the ${sourceName} source could not be read or sampled: ${message(error)}`,
    );
  }

  let samples: CounterSample[];
  try {
    const sources: Array<"radius" | "routeros"> = [
      ...(radiusRequired ? ["radius" as const] : []),
      ...(routerOsRequired ? ["routeros" as const] : []),
    ];
    const sourceSamples = await Promise.all(
      sources.map((source) => loadCounterSamples(ctx.tenantId, from, now, source)),
    );
    samples = sourceSamples.flat();
  } catch (error) {
    return degrade(
      ctx,
      `ingest_usage: counter sample history could not be read: ${message(error)}`,
    );
  }

  const plan = planCounterSampleRollups(samples, windows);
  const writes = plan.writes;

  try {
    await withTenant(ctx.tenantId, async (tx) => {
      await persistRollups(tx, ctx.tenantId, writes);

      // The fair-use check runs against the usage that was just written.
      // The quarter-hour key matches the recurring ingestion interval, so
      // retries remain idempotent while subscribers are rechecked promptly.
      await enqueueFupEnforcement(tx, ctx.tenantId, now);
    });
  } catch (error) {
    return degrade(
      ctx,
      `ingest_usage: the usage rollups could not be written: ${message(error)}`,
    );
  }

  const bytes = writes.reduce((sum, w) => sum + totalBytes(w), 0n);

  return {
    ok: true,
    detail:
      `ingest_usage: ${sourceRowsRead} FreeRADIUS radacct rows sampled, ${samples.length} source-specific counter observations read, ${writes.length} rollups written ` +
      `(${bytes} bytes), ${plan.unmatchedRows} rows ignored (username not on this tenant), ` +
      `${plan.zeroUsageRows} rows ignored (no usage), ` +
      `${radiusRowsWithoutInterim} active RADIUS rows without a reliable interim timestamp; ` +
      `${connectorSnapshots.processed} remote session snapshots reconciled, ${connectorSnapshots.queued} operations queued, ` +
      `${connectorSnapshots.offline} offline connectors, ${connectorSnapshots.failed} failed snapshots.`,
  };
}

function supportsActiveSessionReads(version: string | null): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 1);
}

interface ConnectorSessionOperationRow {
  id: string;
  connectorId: string;
  nasDeviceId: string;
  operation: string;
  status: string;
  idempotencyKey: string;
  result: unknown;
  errorCode: string | null;
  completedAt: Date | null;
  createdAt: Date;
}

interface ConnectorSessionSnapshotGroup {
  nasDeviceId: string;
  bucket: string;
  pppoe?: ConnectorSessionOperationRow;
  hotspot?: ConnectorSessionOperationRow;
}

/**
 * Reconcile completed local-connector session snapshots, then queue the next
 * 15-minute pair for every recently online connector. Results are persisted
 * idempotently using the connector's completion timestamps, so worker retries
 * cannot invent a new session start or duplicate a counter observation.
 */
async function syncConnectorSessionSnapshots(
  tenantId: string,
  now: Date,
): Promise<{ queued: number; processed: number; offline: number; failed: number }> {
  const stats = { queued: 0, processed: 0, offline: 0, failed: 0 };
  const historyFrom = new Date(now.getTime() - 2 * DAY_MS);
  const rows = await withTenant(tenantId, (tx) =>
    tx.networkConnectorOperation.findMany({
      where: {
        tenantId,
        operation: { in: ["router.pppoe.active.read", "router.hotspot.active.read"] },
        idempotencyKey: { startsWith: "usage-snapshot:" },
        createdAt: { gte: historyFrom },
      },
      select: {
        id: true,
        connectorId: true,
        nasDeviceId: true,
        operation: true,
        status: true,
        idempotencyKey: true,
        result: true,
        errorCode: true,
        completedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
  );

  const groups = new Map<string, ConnectorSessionSnapshotGroup>();
  for (const row of rows) {
    const parts = row.idempotencyKey.split(":");
    if (parts.length !== 4 || parts[0] !== "usage-snapshot") continue;
    const [, routerId, bucket, accessType] = parts;
    if (routerId !== row.nasDeviceId || !bucket || !["pppoe", "hotspot"].includes(accessType!)) continue;
    const key = `${routerId}:${bucket}`;
    const group = groups.get(key) ?? { nasDeviceId: routerId, bucket };
    if (accessType === "pppoe") group.pppoe = row;
    if (accessType === "hotspot") group.hotspot = row;
    groups.set(key, group);
  }

  const devicePolls = groups.size > 0
    ? await withTenant(tenantId, (tx) =>
        tx.nasDevice.findMany({
          where: { tenantId, id: { in: [...new Set([...groups.values()].map((group) => group.nasDeviceId))] } },
          select: { id: true, usagePolledAt: true },
        }),
      )
    : [];
  const lastPollAt = new Map(devicePolls.map((device) => [device.id, device.usagePolledAt]));

  for (const group of groups.values()) {
    const pppoe = group.pppoe;
    const hotspot = group.hotspot;
    if (!pppoe || !hotspot) continue;
    const lastApplied = lastPollAt.get(group.nasDeviceId);
    const completedTimes = [pppoe.completedAt, hotspot.completedAt]
      .filter((value): value is Date => value !== null);
    const latestCompletedAt = completedTimes.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    if (latestCompletedAt && lastApplied && latestCompletedAt <= lastApplied) continue;
    if (pppoe.status === "succeeded" && hotspot.status === "succeeded") {
      const pppoeResult = ConnectorStoredSessionResultSchema.safeParse(pppoe.result);
      const hotspotResult = ConnectorStoredSessionResultSchema.safeParse(hotspot.result);
      if (
        pppoe.connectorId !== hotspot.connectorId ||
        !pppoeResult.success ||
        !hotspotResult.success ||
        pppoe.operation !== "router.pppoe.active.read" ||
        hotspot.operation !== "router.hotspot.active.read" ||
        pppoeResult.data.operation !== "router.pppoe.active.read" ||
        hotspotResult.data.operation !== "router.hotspot.active.read" ||
        pppoeResult.data.operationId !== pppoe.id ||
        hotspotResult.data.operationId !== hotspot.id ||
        pppoeResult.data.data.kind !== "pppoe_sessions" ||
        hotspotResult.data.data.kind !== "hotspot_sessions"
      ) {
        stats.failed++;
        await withTenant(tenantId, (tx) =>
          tx.nasDevice.updateMany({
            where: { tenantId, id: group.nasDeviceId },
            data: { usagePollError: "The remote connector returned an invalid session snapshot; no partial snapshot was applied." },
          }),
        );
        continue;
      }

      const pppoeSampledAt = new Date(pppoeResult.data.completedAt);
      const hotspotSampledAt = new Date(hotspotResult.data.completedAt);
      const snapshotAt = pppoeSampledAt > hotspotSampledAt
        ? pppoeSampledAt
        : hotspotSampledAt;
      if (lastApplied && snapshotAt <= lastApplied) continue;
      const pppoeRows: RouterOsReply[] = pppoeResult.data.data.sessions.map((session) => ({
        ".id": session.sessionKey,
        name: session.username,
        uptime: session.uptime,
        bytes: `${session.bytesIn}/${session.bytesOut}`,
        "caller-id": session.macAddress ?? undefined,
        address: session.ipAddress ?? undefined,
      }));
      const hotspotRows: RouterOsReply[] = hotspotResult.data.data.sessions.map((session) => ({
        ".id": session.sessionKey,
        user: session.username,
        uptime: session.uptime,
        "bytes-in": session.bytesIn,
        "bytes-out": session.bytesOut,
        "mac-address": session.macAddress ?? undefined,
        address: session.ipAddress ?? undefined,
      }));

      try {
        await recordRouterSessionSnapshots({
          tenantId,
          nasDeviceId: group.nasDeviceId,
          pppoeRows,
          hotspotRows,
          pppoeSampledAt,
          hotspotSampledAt,
        });
        const sampledAt = pppoeSampledAt > hotspotSampledAt
          ? pppoeSampledAt
          : hotspotSampledAt;
        await withTenant(tenantId, (tx) =>
          tx.nasDevice.updateMany({
            where: { tenantId, id: group.nasDeviceId },
            data: { usagePolledAt: sampledAt, usagePollError: null },
          }),
        );
        stats.processed++;
        lastPollAt.set(group.nasDeviceId, snapshotAt);
      } catch (error) {
        stats.failed++;
        await withTenant(tenantId, (tx) =>
          tx.nasDevice.updateMany({
            where: { tenantId, id: group.nasDeviceId },
            data: { usagePollError: `Remote session snapshot could not be stored: ${message(error)}`.slice(0, 1000) },
          }),
        );
      }
    } else if (
      ["failed", "cancelled"].includes(pppoe.status) ||
      ["failed", "cancelled"].includes(hotspot.status)
    ) {
      stats.failed++;
      const failure = pppoe.errorCode ?? hotspot.errorCode ?? "remote_session_snapshot_failed";
      await withTenant(tenantId, (tx) =>
        tx.nasDevice.updateMany({
          where: { tenantId, id: group.nasDeviceId },
          data: { usagePollError: `Remote session snapshot failed: ${failure}` },
        }),
      );
    }
  }

  const bucket = Math.floor(now.getTime() / (15 * 60 * 1000)).toString();
  const bindings = await withTenant(tenantId, (tx) =>
    tx.routerConnectorBinding.findMany({
      where: { tenantId },
      select: {
        connectorId: true,
        nasDeviceId: true,
        connector: {
          select: {
            status: true,
            version: true,
            lastSeenAt: true,
            tokenExpiresAt: true,
            revokedAt: true,
          },
        },
      },
    }),
  );

  const operations: Prisma.NetworkConnectorOperationCreateManyInput[] = [];
  for (const binding of bindings) {
    const connector = binding.connector;
    const heartbeatFresh =
      connector.status === "online" &&
      connector.revokedAt === null &&
      connector.tokenExpiresAt > now &&
      connector.lastSeenAt !== null &&
      now.getTime() - connector.lastSeenAt.getTime() <= 120_000;
    if (!heartbeatFresh) {
      stats.offline++;
      await withTenant(tenantId, (tx) =>
        tx.nasDevice.updateMany({
          where: { tenantId, id: binding.nasDeviceId },
          data: { usagePollError: "Management connector is offline or stale; no remote session snapshot was requested." },
        }),
      );
      continue;
    }
    if (!supportsActiveSessionReads(connector.version)) {
      stats.failed++;
      await withTenant(tenantId, (tx) =>
        tx.nasDevice.updateMany({
          where: { tenantId, id: binding.nasDeviceId },
          data: { usagePollError: "Connector update required: active session snapshots require version 1.1.0 or later." },
        }),
      );
      continue;
    }

    for (const accessType of ["pppoe", "hotspot"] as const) {
      operations.push({
        tenantId,
        connectorId: binding.connectorId,
        nasDeviceId: binding.nasDeviceId,
        operation: accessType === "pppoe"
          ? "router.pppoe.active.read"
          : "router.hotspot.active.read",
        input: {},
        status: "pending",
        idempotencyKey: `usage-snapshot:${binding.nasDeviceId}:${bucket}:${accessType}`,
        maxAttempts: 3,
        expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      });
    }
  }

  if (operations.length > 0) {
    const created = await withTenant(tenantId, (tx) =>
      tx.networkConnectorOperation.createMany({
        data: operations,
        skipDuplicates: true,
      }),
    );
    stats.queued = created.count;
  }

  return stats;
}

/**
 * Load the last observation before the billing window plus every observation
 * inside it. The prior sample is required to calculate the first in-window
 * delta without counting the cumulative counter twice.
 */
async function loadCounterSamples(
  tenantId: string,
  from: Date,
  to: Date,
  source: "radius" | "routeros",
): Promise<CounterSample[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        source_key: string;
        username: string;
        session_key: string;
        session_started_at: Date;
        sampled_at: Date;
        session_ended_at: Date | null;
        input_octets: bigint;
        output_octets: bigint;
        session_seconds: bigint;
        is_baseline: boolean;
        is_incomplete: boolean;
        is_freshness_sample: boolean;
      }>
    >`
      WITH prior AS (
        SELECT DISTINCT ON (source, source_key)
          source_key, username, session_key, session_started_at, sampled_at,
          session_ended_at, input_octets, output_octets, session_seconds, is_baseline, is_incomplete,
          is_freshness_sample
        FROM usage_counter_samples
        WHERE tenant_id = ${tenantId}::uuid
          AND source = ${source}
          AND sampled_at < ${from}
          AND (session_ended_at IS NULL OR sampled_at <= session_ended_at)
        ORDER BY source, source_key, sampled_at DESC
      ),
      current_window AS (
        SELECT
          source_key, username, session_key, session_started_at, sampled_at,
          session_ended_at, input_octets, output_octets, session_seconds, is_baseline, is_incomplete,
          is_freshness_sample
        FROM usage_counter_samples
        WHERE tenant_id = ${tenantId}::uuid
          AND source = ${source}
          AND sampled_at >= ${from}
          AND sampled_at <= ${to}
          AND (session_ended_at IS NULL OR sampled_at <= session_ended_at)
      )
      SELECT * FROM prior
      UNION ALL
      SELECT * FROM current_window
      ORDER BY source_key, sampled_at
    `;

    return rows.map((row) => ({
      source,
      sourceKey: row.source_key,
      username: row.username,
      sessionKey: row.session_key,
      sessionStartedAt: row.session_started_at,
      sampledAt: row.sampled_at,
      sessionEndedAt: row.session_ended_at,
      inputOctets: row.input_octets,
      outputOctets: row.output_octets,
      sessionSeconds: row.session_seconds,
      isBaseline: row.is_baseline,
      isIncomplete: row.is_incomplete,
      isFreshnessSample: row.is_freshness_sample,
    }));
  });
}

/**
 * Persist the latest FreeRADIUS cumulative counters as immutable observations.
 *
 * A synthetic zero baseline at session start makes the first observed interval
 * explicit and estimated. Later ingests add another observation; retries at
 * the same timestamp are harmless because the sample key is unique.
 */
async function persistRadiusCounterSamples(
  tenantId: string,
  rows: readonly AccountingRow[],
  sampledAt: Date,
  sharedRadius: boolean,
): Promise<number> {
  const sourceKeyFor = (row: AccountingRow) =>
    createHash("sha256")
      .update([
        row.nasipaddress ?? "",
        row.acctsessionid ?? "",
        row.username ?? "",
        row.starttime.toISOString(),
      ].join("\\0"))
      .digest("hex");
  const foreignSourceKeys = sharedRadius
    ? rows.flatMap((row) =>
        row.username && row.acctsessionid &&
        !platformUsernameFor(tenantId, row.username, true)
          ? [sourceKeyFor(row)]
          : [],
      )
    : [];
  const prepared = rows.flatMap((row) => {
    if (!row.username || !row.acctsessionid) return [];
    const username = platformUsernameFor(tenantId, row.username, sharedRadius);
    if (!username) return [];

    const sourceKey = sourceKeyFor(row);
    const observedAt = accountingObservationAt(row, sampledAt);
    const baseline = {
      tenantId,
      source: "radius",
      sourceKey,
      username,
      nasAddress: row.nasipaddress,
      sessionKey: row.acctsessionid,
      sessionStartedAt: row.starttime,
      sampledAt: row.starttime,
      inputOctets: 0n,
      outputOctets: 0n,
      sessionSeconds: 0n,
      isBaseline: true,
      isFreshnessSample: false,
    };
    const observation =
      observedAt && observedAt.getTime() > row.starttime.getTime()
        ? {
            tenantId,
            source: "radius",
            sourceKey,
            username,
            nasAddress: row.nasipaddress,
            sessionKey: row.acctsessionid,
            sessionStartedAt: row.starttime,
            sampledAt: observedAt,
            inputOctets: row.acctinputoctets,
            outputOctets: row.acctoutputoctets,
            sessionSeconds: BigInt(Math.max(0, Math.floor(row.acctsessiontime))),
            sessionEndedAt: row.stoptime,
            isBaseline: false,
            isFreshnessSample: true,
          }
        : null;

    return [{
      row,
      sourceKey,
      username,
      hasReliableObservation: observation !== null,
      samples: observation ? [baseline, observation] : [baseline],
    }];
  });

  if (prepared.length === 0 && foreignSourceKeys.length === 0) return 0;
  await withTenant(tenantId, async (tx) => {
    if (foreignSourceKeys.length > 0) {
      await tx.usageCounterSample.deleteMany({
        where: {
          tenantId,
          source: "radius",
          sourceKey: { in: foreignSourceKeys },
        },
      });
    }
    // Older shared-RADIUS samples were stored with the namespaced database
    // username. Normalize this tenant's historical rows in one statement.
    if (sharedRadius) {
      const prefix = tenantPrefix(tenantId);
      await tx.$executeRaw`
        UPDATE usage_counter_samples
           SET username = substring(username FROM ${prefix.length + 2})
         WHERE tenant_id = ${tenantId}::uuid
           AND source = 'radius'
           AND username LIKE ${prefix + ".%"}
      `;
    }
    for (let index = 0; index < foreignSourceKeys.length; index += 500) {
      const chunk = foreignSourceKeys.slice(index, index + 500);
      await tx.usageCounterSample.deleteMany({
        where: {
          tenantId,
          source: "radius",
          sourceKey: { in: chunk },
        },
      });
    }

    if (prepared.length > 0) {
      await tx.usageCounterSample.createMany({
        data: prepared.flatMap((item) => item.samples),
        skipDuplicates: true,
      });
    }

    for (const item of prepared) {
      if (!item.row.stoptime) continue;
      await tx.usageCounterSample.updateMany({
        where: {
          tenantId,
          source: "radius",
          sourceKey: item.sourceKey,
          sessionEndedAt: null,
        },
        data: { sessionEndedAt: item.row.stoptime },
      });
    }
  });

  return prepared.filter((item) => !item.row.stoptime && !item.hasReliableObservation).length;
}

/**
 * The billing periods each subscription's usage is rolled up into.
 *
 * The current period, and the period before it. The previous period is
 * derived from the length of the current one — the cycle anchor is preserved
 * on the subscription, so the length does not drift when a plan changes.
 */
async function loadSubscriptionWindows(
  tenantId: string,
  windowFrom: Date,
  now: Date,
  radiusAvailable: boolean,
): Promise<SubscriptionWindow[]> {
  return withTenant(tenantId, async (tx) => {
    const subscriptions = await tx.subscription.findMany({
      select: {
        id: true,
        radiusUsername: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
        cycleAnchor: true,
        accessType: true,
        nasDeviceId: true,
        authAuthority: true,
        radiusProvision: { select: { accountingSource: true } },
        plan: { select: { validityDays: true, onlineTimeLimitSeconds: true } },
      },
    });

    const windows: SubscriptionWindow[] = [];

    for (const subscription of subscriptions) {
      const currentStart = subscription.currentPeriodStart;
      const currentEnd = subscription.currentPeriodEnd;

      // A subscription whose period ended before the lookback window is
      // not recomputed — there is nothing left to collect for it.
      if (currentEnd < windowFrom) continue;

      const periods: UsagePeriod[] = [
        { periodStart: currentStart, periodEnd: currentEnd },
      ];

      const previous = previousUsagePeriod({
        cycleAnchor: subscription.cycleAnchor,
        currentPeriodStart: currentStart,
        accessType: subscription.accessType,
        validityDays: subscription.plan.validityDays,
      });
      // On the first monthly billing period, advancePeriod(anchor, now - 1ms)
      // can resolve to the current period itself. Do not add the same window
      // twice or the fair-use counter will be doubled for new subscribers.
      if (
        previous &&
        previous.periodEnd > windowFrom &&
        previous.periodStart < now
      ) {
        periods.unshift(previous);
      }

      windows.push({
        subscriptionId: subscription.id,
        username: subscription.radiusUsername,
        periods,
        accountingSource: accountingSourceForSubscription({
          requestedAuthority: subscription.authAuthority as "automatic" | "freeradius" | "router_local",
          accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
          onlineTimeLimitSeconds: subscription.plan.onlineTimeLimitSeconds,
          radiusAvailable,
          assignedNasDeviceId: subscription.nasDeviceId,
          resolvedAccountingSource: subscription.radiusProvision?.accountingSource === "radius" || subscription.radiusProvision?.accountingSource === "routeros"
            ? subscription.radiusProvision.accountingSource
            : null,
        }),
      });
    }

    return windows;
  });
}

/**
 * Queue fair-use enforcement after a successful usage ingest.
 *
 * The recurring scheduler runs ingestion every fifteen minutes. Keying the
 * follow-up by that same window makes retries idempotent without allowing an
 * independent enforcement schedule to act on stale rollups.
 */
async function enqueueFupEnforcement(
  tx: TenantClient,
  tenantId: string,
  now: Date,
): Promise<void> {
  const quarterHourBucket = Math.floor(now.getTime() / (15 * 60 * 1000));

  await tx.jobQueue.createMany({
    data: [
      {
        tenantId,
        kind: FUP_ENFORCE_JOB,
        payload: { triggeredBy: INGEST_USAGE_JOB },
        idempotencyKey: `fup:${tenantId}:${quarterHourBucket}`,
      },
    ],
    skipDuplicates: true,
  });
}

// ---------------------------------------------------------------------------
// fup_enforce
// ---------------------------------------------------------------------------

/**
 * Enforce the fair-use cap.
 *
 * Every subscription that is over its cap is throttled — the session is
 * slowed down, not cut — and the new rate is pushed to the live session
 * with a CoA request. A subscriber with no live session has nothing to
 * throttle; that is reported rather than passed over.
 */
export async function fupEnforce(ctx: JobContext): Promise<JobResult> {
  let radiusTarget: Awaited<ReturnType<typeof resolveRadiusTarget>> = {
    url: null,
    shared: false,
  };
  let radiusResolutionError: string | null = null;
  let radiusAvailableForPolicy = false;
  try {
    radiusTarget = await resolveRadiusTarget(ctx.tenantId);
    radiusAvailableForPolicy = Boolean(radiusTarget.url);
  } catch (error) {
    // Preserve a conservative central-RADIUS policy for automatic PPPoE
    // subscribers when the target cannot be resolved. Do not silently fall
    // back to RouterOS-local enforcement; explicit local-auth cohorts can
    // still be processed independently below.
    radiusResolutionError = message(error);
    radiusAvailableForPolicy = true;
  }
  const url = radiusTarget.url;
  const now = new Date();
  const throttleOverride = envInt("FUP_THROTTLE_KBPS", 0) || null;
  let tenantFairUse = DEFAULT_FAIR_USE;
  try {
    tenantFairUse = await readFairUseSettings(ctx.tenantId);
  } catch (error) {
    return degrade(ctx, `fup_enforce: could not read the ISP fair-use policy: ${message(error)}`);
  }

  let state: FupSubscription[];
  try {
    // Load source-specific state before touching the RADIUS database. A tenant
    // with only RouterOS-local subscribers must not depend on an unused RADIUS
    // database being reachable.
    state = await loadFupState(
      ctx.tenantId,
      radiusAvailableForPolicy,
      radiusTarget.shared,
      null,
    );
  } catch (error) {
    return degrade(
      ctx,
      `fup_enforce: could not read the subscriptions of tenant ${ctx.tenantId}: ${message(error)}`,
    );
  }

  const radiusState = state.filter((subscription) => subscription.accountingSource === "radius");
  const localState = state.filter((subscription) => subscription.accountingSource === "routeros");

  if (radiusState.length === 0) {
    return enforceLocalAuthFairUse(ctx, localState, new Set(), tenantFairUse);
  }

  if (!url) {
    const localResult = await enforceLocalAuthFairUse(
      ctx,
      localState,
      new Set(radiusState.map((subscription) => subscription.radiusUsername)),
      tenantFairUse,
    );
    return degrade(
      ctx,
      `fup_enforce: ${radiusState.length} subscription(s) require FreeRADIUS, but ${radiusResolutionError ? `the RADIUS target could not be resolved: ${radiusResolutionError}` : "no RADIUS database is configured"}. Local enforcement result: ${localResult.detail}`,
    );
  }

  let liveRadiusUsernames: Set<string>;
  try {
    const accountingRows = await RadiusAccountingSource.forUrl(url).readRows({
      from: new Date(now.getTime() - 60_000),
      to: now,
    });
    liveRadiusUsernames = new Set(
      accountingRows.flatMap((row) => {
        if (row.stoptime || !row.username) return [];
        const username = platformUsernameFor(
          ctx.tenantId,
          row.username,
          radiusTarget.shared,
        );
        return username ? [username] : [];
      }),
    );
    for (const subscription of radiusState) {
      if (!liveRadiusUsernames.has(subscription.radiusUsername)) continue;
      subscription.hasLiveSession = true;
      subscription.measurementFresh = isUsageMeasurementFresh({
        hasLiveSession: true,
        latestSampleAt: subscription.latestLiveSampleAt,
        now,
        maxAgeMs: 45 * 60 * 1000,
      });
    }
  } catch (error) {
    const localResult = await enforceLocalAuthFairUse(
      ctx,
      localState,
      new Set(radiusState.map((subscription) => subscription.radiusUsername)),
      tenantFairUse,
    );
    return degrade(
      ctx,
      `fup_enforce: could not confirm live RADIUS sessions: ${message(error)}. Local enforcement result: ${localResult.detail}`,
    );
  }

  const source = RadiusAccountingSource.forUrl(url);
  const devices = await withTenant(ctx.tenantId, async (tx) =>
    nasTargetsFrom(
      await tx.nasDevice.findMany({ where: { isActive: true } }),
      ctx.tenantId,
    ),
  );

  let throttled = 0;
  let restored = 0;
  let alreadyThrottled = 0;
  let noLiveSession = 0;
  let failed = 0;
  const problems: string[] = [];
  const unconfirmedRadiusUsernames = new Set<string>();

  for (const subscription of radiusState) {
    const radiusUsername = radiusUsernameFor(
      ctx.tenantId,
      subscription.radiusUsername,
      radiusTarget.shared,
    );

    // Never turn a failed/stale poll into a zero-usage decision. Preserve the
    // last verified network state until a fresh sample can be reconciled.
    if (shouldPauseFairUseEnforcement({
      hasLiveSession: subscription.hasLiveSession,
      measured: subscription.measured,
      measurementFresh: subscription.measurementFresh,
      measurementComplete: subscription.measurementComplete,
    })) {
      unconfirmedRadiusUsernames.add(subscription.radiusUsername);
      continue;
    }

    const cap = capBytesForPlan(subscription.plan);
    const used = usedBytesForPeriod(
      subscription.rollups,
      subscription.currentPeriodStart,
      subscription.currentPeriodEnd,
    );

    const fairUsePolicy = resolveFairUsePolicy(subscription.plan, tenantFairUse);
    const throttlePlan = {
      ...subscription.plan,
      fairUseThrottleKbps: fairUsePolicy.throttleKbps,
    };
    const throttleRates = throttleRatesFor(throttlePlan, tenantFairUse.configured ? null : throttleOverride);
    const decision = evaluateFup({
      usedBytes: used,
      capBytes: cap,
      throttleKbps: throttleRates.downloadKbps,
      throttleDownloadKbps: throttleRates.downloadKbps,
      throttleUploadKbps: throttleRates.uploadKbps,
      vendor: vendorOf(subscription.plan),
      accessType: subscription.accessType,
      fairUseEnabled: fairUsePolicy.enabled,
      fairUseAccess: fairUsePolicy.access,
      fairUseAction: fairUsePolicy.action,
    });

    const applied = await readAppliedAttributes(ctx.tenantId, subscription.id);
    const planAttributes = projectPlanToAttributes(
      {
        downloadKbps: subscription.plan.downloadKbps,
        uploadKbps: subscription.plan.uploadKbps,
        hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes,
        accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
        mikrotikProfile: profileNameFor(subscription.plan),
        maxDevices: subscription.plan.maxDevices,
      },
      vendorOf(subscription.plan),
    );
    const vendor = vendorOf(subscription.plan);

    if (decision.action !== "throttle") {
      // A prior fair-use CoA must be actively reversed when the allowance
      // resets or the plan changes. Restore every live session, not only the
      // most recent one.
      if (!applied || sameAttributes(applied.attributes, planAttributes)) continue;

      let liveRestores;
      try {
        liveRestores = await source.findLiveSessions(radiusUsername);
      } catch (error) {
        problems.push(
          `${subscription.radiusUsername}: live sessions could not be read for throttle restoration (${message(error)})`,
        );
        failed++;
        continue;
      }

      if (liveRestores.length === 0) {
        // No active session needs a CoA. The next login already receives the
        // restored plan reply, so record the desired state for that login.
        await recordThrottle(ctx.tenantId, subscription.id, planAttributes, now);
        noLiveSession++;
        continue;
      }

      let allRestored = true;
      for (const liveRestore of liveRestores) {
        if (!liveRestore.sessionId) {
          problems.push(
            `${subscription.radiusUsername}: a live session has no Acct-Session-Id and could not be restored`,
          );
          failed++;
          allRestored = false;
          continue;
        }

        const restore = coaRestoreFromPlan({
          username: radiusUsername,
          sessionId: liveRestore.sessionId,
          vendor,
          planAttributes,
        });
        if (!restore) {
          problems.push(
            `${subscription.radiusUsername}: no supported CoA attributes were available to restore the plan; re-authentication is required`,
          );
          failed++;
          allRestored = false;
          continue;
        }

        const nasIpRestore = liveRestore.nasIpAddress;
        const deviceRestore = deviceFor(devices, nasIpRestore);
        const hostRestore = deviceRestore?.ipAddress ?? nasIpRestore;
        if (!deviceRestore || !hostRestore || !nasIpRestore) {
          problems.push(
            `${subscription.radiusUsername}: no configured NAS is available to restore session ${liveRestore.sessionId}`,
          );
          failed++;
          allRestored = false;
          continue;
        }

        const result = await sendCoa(
          {
            host: hostRestore,
            nasIp: nasIpRestore,
            port: deviceRestore.coaPort || 3799,
            secret: deviceRestore.secret,
          },
          restore,
        );
        if (!result.ok) {
          problems.push(
            `${subscription.radiusUsername} session ${liveRestore.sessionId}: plan-rate restoration was not accepted (${result.error ?? "unknown error"})`,
          );
          failed++;
          allRestored = false;
          continue;
        }
        restored++;
      }

      if (allRestored) {
        await recordThrottle(ctx.tenantId, subscription.id, planAttributes, now);
      }
      continue;
    }

    let liveSessions;
    try {
      liveSessions = await source.findLiveSessions(radiusUsername);
    } catch (error) {
      problems.push(
        `${subscription.radiusUsername}: live sessions could not be read (${message(error)})`,
      );
      failed += 1;
      continue;
    }

    if (liveSessions.length === 0) {
      // No session to slow down. A later login starts after applied.appliedAt
      // and will be picked up by the next enforcement pass.
      noLiveSession += 1;
      continue;
    }

    const alreadyApplied = Boolean(
      applied && sameAttributes(applied.attributes, decision.attributes),
    );
    const sessionsToThrottle = sessionsNeedingCoa(liveSessions, {
      alreadyApplied,
      appliedAt: applied?.appliedAt ?? null,
    });
    alreadyThrottled += liveSessions.length - sessionsToThrottle.length;
    if (sessionsToThrottle.length === 0) continue;

    let allThrottled = true;
    for (const live of sessionsToThrottle) {
      if (!live.sessionId) {
        problems.push(
          `${subscription.radiusUsername}: a live session has no Acct-Session-Id and could not be throttled`,
        );
        failed++;
        allThrottled = false;
        continue;
      }

      const throttle = coaThrottleFromDecision({
        username: radiusUsername,
        sessionId: live.sessionId,
        decision,
        vendor,
      });
      if (!throttle) {
        problems.push(
          `${subscription.radiusUsername} session ${live.sessionId}: no CoA throttle could be built`,
        );
        failed++;
        allThrottled = false;
        continue;
      }

      const nasIp = live.nasIpAddress;
      const device = deviceFor(devices, nasIp);
      if (!device || !nasIp) {
        problems.push(
          `${subscription.radiusUsername}: no NAS device is configured for ${live.nasIpAddress ?? "an unknown address"}, so session ${live.sessionId} could not be throttled`,
        );
        failed++;
        allThrottled = false;
        continue;
      }

      const host = device.ipAddress ?? nasIp;
      if (!host) {
        problems.push(
          `${subscription.radiusUsername}: the NAS device has no address, so session ${live.sessionId} could not be throttled`,
        );
        failed++;
        allThrottled = false;
        continue;
      }

      const result = await sendCoa(
        {
          host,
          nasIp,
          port: device.coaPort || 3799,
          secret: device.secret,
        },
        throttle,
      );

      if (!result.ok) {
        problems.push(
          `${subscription.radiusUsername} session ${live.sessionId}: the throttle was not accepted (${result.error ?? "unknown error"})`,
        );
        failed++;
        allThrottled = false;
        continue;
      }
      throttled++;
    }

    // Record the subscription-level state only after every required live
    // session accepted it. The timestamp lets the next run detect logins
    // that happened after this application and CoA only those new sessions.
    if (allThrottled) {
      await recordThrottle(ctx.tenantId, subscription.id, decision.attributes, now);
    }
  }

  // Local-auth subscribers must use RouterOS queues even when this tenant
  // also has a configured FreeRADIUS database. Reconcile this cohort separately;
  // the local pass also removes orphaned Tenvik queues after authority changes.
  // If any central-RADIUS decision is unconfirmed, preserve the last
  // verified local queue for every RADIUS-owned subscriber. A failed CoA
  // must never restore full speed by deleting a previously applied queue.
  const preserveQueueOwners = new Set(unconfirmedRadiusUsernames);
  if (problems.length > 0) {
    for (const subscription of radiusState) {
      preserveQueueOwners.add(subscription.radiusUsername);
    }
  }
  const localResult = await enforceLocalAuthFairUse(ctx, localState, preserveQueueOwners, tenantFairUse);
  if (!localResult.ok) {
    failed++;
    problems.push(localResult.detail ?? "local RouterOS enforcement failed");
  }

  const summary =
    `fup_enforce: ${throttled} RADIUS sessions throttled, ${restored} restored, ${alreadyThrottled} already at the throttled rate, ` +
    `${noLiveSession} with no live session, ${failed} failed; ${localResult.detail}`;

  if (problems.length > 0) {
    const detail = `${summary} ${problems.slice(0, 5).join("; ")}`;
    console.error(`[usage] ${detail}`);
    await markJobFailed(ctx, detail);
    return { ok: false, detail };
  }

  return { ok: true, detail: summary };
}

/**
 * Enforce fair use on RouterOS-local subscribers without touching RADIUS
 * managed accounts. A managed simple queue is attached to each live session
 * IP; removing that queue restores the subscriber's untouched plan/profile
 * rate. The queue name and comment are tenant-scoped and deterministic.
 */
async function enforceLocalAuthFairUse(
  ctx: JobContext,
  state: FupSubscription[],
  preserveQueueOwners: ReadonlySet<string> = new Set(),
  tenantFairUse: typeof DEFAULT_FAIR_USE = DEFAULT_FAIR_USE,
): Promise<JobResult> {
  const [allRouterIds, connectorBindings] = await Promise.all([
    withTenant(ctx.tenantId, (tx) =>
      tx.nasDevice.findMany({
        where: { isActive: true },
        select: { id: true },
      }),
    ),
    withTenant(ctx.tenantId, (tx) =>
      tx.routerConnectorBinding.findMany({
        where: { tenantId: ctx.tenantId },
        select: {
          connectorId: true,
          nasDeviceId: true,
          connector: {
            select: {
              version: true,
              status: true,
              lastSeenAt: true,
              tokenExpiresAt: true,
              revokedAt: true,
            },
          },
        },
      }),
    ),
  ]);
  const connectorManagedRouterIds = new Set(
    connectorBindings.map((binding) => binding.nasDeviceId),
  );
  // Connector-managed routers are always excluded from cloud-side RouterOS
  // sockets; their typed operations are executed by the site connector.
  const routerIds = allRouterIds.filter(
    (router) => !connectorManagedRouterIds.has(router.id),
  );

  let throttled = 0;
  let alreadyThrottled = 0;
  let restored = 0;
  let noLiveSession = 0;
  let failed = 0;
  const problems: string[] = [];

  for (const subscription of state) {
    if (shouldPauseFairUseEnforcement({
      hasLiveSession: subscription.hasLiveSession,
      measured: subscription.measured,
      measurementFresh: subscription.measurementFresh,
      measurementComplete: subscription.measurementComplete,
    })) {
      continue;
    }

    const cap = capBytesForPlan(subscription.plan);
    const used = usedBytesForPeriod(
      subscription.rollups,
      subscription.currentPeriodStart,
      subscription.currentPeriodEnd,
    );
    const fairUsePolicy = resolveFairUsePolicy(subscription.plan, tenantFairUse);
    const throttlePlan = {
      ...subscription.plan,
      fairUseThrottleKbps: fairUsePolicy.throttleKbps,
    };
    const throttleRates = throttleRatesFor(
      throttlePlan,
      tenantFairUse.configured ? null : (envInt("FUP_THROTTLE_KBPS", 0) || null),
    );
    const decision = evaluateFup({
      usedBytes: used,
      capBytes: cap,
      throttleKbps: throttleRates.downloadKbps,
      throttleDownloadKbps: throttleRates.downloadKbps,
      throttleUploadKbps: throttleRates.uploadKbps,
      vendor: vendorOf(subscription.plan),
      accessType: subscription.accessType,
      fairUseEnabled: fairUsePolicy.enabled,
      fairUseAccess: fairUsePolicy.access,
      fairUseAction: fairUsePolicy.action,
    });
    const exceeded = decision.action === "throttle";
    const liveSessions = exceeded || connectorManagedRouterIds.size > 0
      ? await withTenant(ctx.tenantId, (tx) =>
          tx.networkSessionLog.findMany({
            where: {
              tenantId: ctx.tenantId,
              username: subscription.radiusUsername,
              endedAt: null,
            },
            orderBy: { startedAt: "desc" },
            select: { nasDeviceId: true, ipAddress: true },
          }),
        )
      : [];

    if (exceeded && liveSessions.length === 0) noLiveSession++;

    const liveConnectorSession = liveSessions.find(
      (session) => session.nasDeviceId && connectorManagedRouterIds.has(session.nasDeviceId),
    );
    const assignedConnectorRouter = subscription.nasDeviceId !== null &&
      connectorManagedRouterIds.has(subscription.nasDeviceId);
    const previous = await readAppliedAttributes(ctx.tenantId, subscription.id);
    const hasConnectorQueue = Boolean(
      previous?.attributes.some((attribute) => attribute.attribute === "Tenvik-Connector-Queue"),
    );
    const { byRouter: liveByRouter, invalidCount } =
      collectLocalFupTargets(liveSessions);

    if (assignedConnectorRouter || liveConnectorSession || hasConnectorQueue) {
      const mixedRouterSessions = liveSessions.some(
        (session) => session.nasDeviceId && !connectorManagedRouterIds.has(session.nasDeviceId),
      );
      if (mixedRouterSessions) {
        const reason = "This subscriber has live sessions on both connector-managed and directly managed routers. Mixed-path fair-use reconciliation is paused to avoid a partially applied throttle.";
        problems.push(`${subscription.radiusUsername}: ${reason}`);
        failed++;
        await recordConnectorFupUnavailable(ctx.tenantId, subscription.id, reason);
        continue;
      }
      if (exceeded && invalidCount > 0) {
        const reason = `${invalidCount} live session(s) have no valid router/IP identity; no queue changes were requested.`;
        problems.push(`${subscription.radiusUsername}: ${reason}`);
        failed++;
        await recordConnectorFupUnavailable(ctx.tenantId, subscription.id, reason);
        continue;
      }
      let remote: { status: "applied" | "pending" | "failed"; reason: string };
      try {
        remote = await reconcileConnectorFairUseQueues({
          tenantId: ctx.tenantId,
          subscriptionId: subscription.id,
          username: subscription.radiusUsername,
          bindings: connectorBindings,
          targetsByRouter: liveByRouter,
          exceeded,
          downloadKbps: decision.throttleDownloadKbps ?? decision.throttleKbps,
          uploadKbps: decision.throttleUploadKbps ?? decision.throttleKbps,
          restoreAttributes: projectPlanToAttributes(
            {
              downloadKbps: subscription.plan.downloadKbps,
              uploadKbps: subscription.plan.uploadKbps,
              hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes,
              accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
              mikrotikProfile: profileNameFor(subscription.plan),
              maxDevices: subscription.plan.maxDevices,
            },
            vendorOf(subscription.plan),
          ),
          now: new Date(),
        });
      } catch (error) {
        remote = { status: "failed", reason: message(error) };
      }
      if (remote.status === "applied") {
        if (exceeded && liveSessions.length > 0) throttled++;
        else restored++;
        continue;
      }
      if (remote.status === "pending") {
        await recordConnectorFupPending(ctx.tenantId, subscription.id, remote.reason);
        continue;
      }
      problems.push(`${subscription.radiusUsername}: ${remote.reason}`);
      failed++;
      await recordConnectorFupUnavailable(ctx.tenantId, subscription.id, remote.reason);
      continue;
    }

    if (exceeded && invalidCount > 0) {
      problems.push(
        `${subscription.radiusUsername}: ${invalidCount} live session(s) have no valid router/IP identity; existing Tenvik queues were left untouched`,
      );
      failed++;
      continue;
    }

    const routersToCheck = new Set(routerIds.map((router) => router.id));
    for (const id of liveByRouter.keys()) routersToCheck.add(id);

    let appliedToLiveSession = false;
    let writesSucceeded = true;
    let routersChecked = 0;
    for (const routerId of routersToCheck) {
      const targets = liveByRouter.get(routerId) ?? [];
      const resolved = await resolveRouter(ctx.tenantId, routerId);
      if (!resolved.ok) {
        problems.push(`${subscription.radiusUsername}: ${resolved.error}`);
        failed++;
        writesSucceeded = false;
        continue;
      }

      const client = new RouterOsClient({
        host: resolved.router.host,
        port: resolved.router.apiPort,
        username: resolved.router.username,
        password: resolved.router.password,
        timeoutMs: 10_000,
      });

      try {
        await client.login();
        if (exceeded && targets.length > 0) {
          const firewallRules = await client.command([
            "/ip/firewall/filter/print",
          ]);
          if (hasActiveFastTrackRule(firewallRules)) {
            const reason =
              "FastTrack is enabled on this router. RouterOS FastTracked traffic bypasses simple queues, so the fair-use throttle is not reported as applied. Exclude this subscriber traffic from FastTrack or use a queue-tree design.";
            problems.push(`${subscription.radiusUsername} on ${resolved.router.name}: ${reason}`);
            failed++;
            writesSucceeded = false;
            await recordThrottleFailure(ctx.tenantId, subscription.id, reason);
            continue;
          }
        }
        const queues = await client.listSimpleQueues();
        routersChecked++;
        const managed = queues.filter((queue) =>
          isLocalFupQueueForSubscription(
            queue.comment,
            ctx.tenantId,
            subscription.radiusUsername,
          ),
        );

        if (exceeded && targets.length > 0) {
          const planned = targets.map((target) => ({
            target,
            name: localFupQueueName(
              subscription.radiusUsername,
              target,
              ctx.tenantId,
            ),
            comment: localFupQueueComment(
              ctx.tenantId,
              subscription.radiusUsername,
              target,
            ),
          }));
          const conflict = planned.find((item) => {
            const existing = queues.find((queue) => queue.name === item.name);
            if (existing && existing.comment !== item.comment) return true;
            const targetOwner = queues.find((queue) =>
              queue.target === item.target &&
              !isLocalFupQueueForSubscription(
                queue.comment,
                ctx.tenantId,
                subscription.radiusUsername,
              ),
            );
            return Boolean(targetOwner);
          });
          if (conflict) {
            problems.push(
              `${subscription.radiusUsername}: queue ${conflict.name} exists but is not Tenvik-managed; it was left untouched`,
            );
            failed++;
            writesSucceeded = false;
            continue;
          }

          const maxLimit = maxLimitString(
            decision.throttleDownloadKbps ?? decision.throttleKbps,
            decision.throttleUploadKbps ?? decision.throttleKbps,
          );
          for (const item of planned) {
            const existing = queues.find((queue) => queue.name === item.name);
            if (existing?.comment === item.comment) {
              if (existing.target === item.target && existing["max-limit"] === maxLimit) {
                alreadyThrottled++;
              } else {
                await client.setSimpleQueue({
                  name: item.name,
                  target: item.target,
                  maxLimit,
                });
                throttled++;
              }
            } else {
              await client.addSimpleQueue({
                name: item.name,
                target: item.target,
                maxLimit,
                comment: item.comment,
                placeBefore: "0",
              });
              throttled++;
            }
          }

          // A successful API command is not the applied state. Read the
          // queue table again and verify every current target before retiring
          // any previous queue or recording the throttle as applied.
          const verifiedQueues = await client.listSimpleQueues();
          const unverified = planned.find((item) => {
            const queue = verifiedQueues.find((candidate) => candidate.name === item.name);
            return !queue ||
              queue.comment !== item.comment ||
              queue.target !== item.target ||
              queue["max-limit"] !== maxLimit;
          });
          if (unverified) {
            throw new Error(
              `RouterOS acknowledged the fair-use queue write but read-back did not match for ${unverified.name}.`,
            );
          }

          // Do not remove old or stale queues until every current IP target
          // on this router has been successfully written and read back.
          const expectedComments = new Set(planned.map((item) => item.comment));
          for (const queue of managed) {
            if (expectedComments.has(queue.comment ?? "") || !queue.name) continue;
            await client.removeSimpleQueue(queue.name);
            restored++;
          }
          appliedToLiveSession = true;
        } else {
          // The subscriber is under cap or has no live session on this
          // router. Remove only queues with this tenant/subscriber marker.
          for (const queue of managed) {
            if (!queue.name) continue;
            await client.removeSimpleQueue(queue.name);
            restored++;
          }
          const remainingManaged = (await client.listSimpleQueues()).filter((queue) =>
            isLocalFupQueueForSubscription(
              queue.comment,
              ctx.tenantId,
              subscription.radiusUsername,
            ),
          );
          if (remainingManaged.length > 0) {
            throw new Error(
              `RouterOS acknowledged queue removal but ${remainingManaged.length} Tenvik fair-use queue(s) remain.`,
            );
          }
        }
      } catch (error) {
        problems.push(
          `${subscription.radiusUsername} on ${resolved.router.name}: ${message(error)}`,
        );
        failed++;
        writesSucceeded = false;
      } finally {
        client.close();
      }
    }

    if (exceeded && liveSessions.length > 0 && appliedToLiveSession && writesSucceeded) {
      try {
        const localAttributes = [
          {
            attribute: "Tenvik-Local-Queue",
            value: `${decision.throttleDownloadKbps ?? decision.throttleKbps}/${decision.throttleUploadKbps ?? decision.throttleKbps}`,
          },
        ];
        // Record every successful pass so a previous FastTrack degradation
        // is cleared as soon as the queue is enforceable again.
        await recordThrottle(
          ctx.tenantId,
          subscription.id,
          localAttributes,
          new Date(),
        );
      } catch (error) {
        problems.push(
          `${subscription.radiusUsername}: could not record the applied local throttle (${message(error)})`,
        );
        failed++;
      }
    } else if ((!exceeded || liveSessions.length === 0) && writesSucceeded && routersChecked > 0) {
      try {
        const recordedAttributes = await readAppliedAttributes(ctx.tenantId, subscription.id);
        if (
          recordedAttributes?.attributes.some((item) => item.attribute === "Tenvik-Local-Queue") ||
          (recordedAttributes?.state === "degraded" &&
            hasFastTrackDegradation(recordedAttributes.lastError))
        ) {
          await recordThrottle(
            ctx.tenantId,
            subscription.id,
            projectPlanToAttributes(
              {
                downloadKbps: subscription.plan.downloadKbps,
                uploadKbps: subscription.plan.uploadKbps,
                hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes,
                accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
                mikrotikProfile: profileNameFor(subscription.plan),
                maxDevices: subscription.plan.maxDevices,
              },
              vendorOf(subscription.plan),
            ),
            new Date(),
          );
        }
      } catch (error) {
        problems.push(
          `${subscription.radiusUsername}: could not record the restored plan speed (${message(error)})`,
        );
        failed++;
      }
    }
  }

  // Suspended or deleted subscriptions are absent from the enforcement
  // state. Sweep only queues carrying this tenant's explicit ownership
  // marker so a stale fair-use queue cannot survive account suspension.
  const activeUsernames = new Set([
    ...state.map((subscription) => subscription.radiusUsername),
    ...preserveQueueOwners,
  ]);
  let orphanCleanupPending = 0;
  if (connectorBindings.length > 0) {
    const cleanup = await reconcileConnectorFairUseOrphans({
      tenantId: ctx.tenantId,
      bindings: connectorBindings,
      activeUsernames: [...activeUsernames],
      now: new Date(),
    });
    failed += cleanup.failed.length;
    orphanCleanupPending += cleanup.pending;
    problems.push(...cleanup.failed);
  }
  const orphanPrefix = `tenvik:fup:${ctx.tenantId}:`;
  for (const router of routerIds) {
    const resolved = await resolveRouter(ctx.tenantId, router.id);
    if (!resolved.ok) {
      problems.push(`Router ${router.id}: orphaned fair-use queue cleanup could not resolve the router (${resolved.error})`);
      failed++;
      continue;
    }
    const client = new RouterOsClient({
      host: resolved.router.host,
      port: resolved.router.apiPort,
      username: resolved.router.username,
      password: resolved.router.password,
      timeoutMs: 10_000,
    });
    try {
      await client.login();
      const queues = await client.listSimpleQueues();
      for (const queue of queues) {
        const comment = queue.comment ?? "";
        if (!comment.startsWith(orphanPrefix)) continue;
        const owner = localFupQueueOwner(comment, ctx.tenantId);
        if (!owner || activeUsernames.has(owner) || !queue.name) continue;
        await client.removeSimpleQueue(queue.name);
        restored++;
      }
    } catch (error) {
      problems.push(`Router ${resolved.router.name}: orphaned fair-use queue cleanup failed (${message(error)})`);
      failed++;
    } finally {
      client.close();
    }
  }

  const summary =
    `fup_enforce (local auth): ${throttled} throttles applied/updated, ${alreadyThrottled} already active, ${restored} restored/cleaned, ${noLiveSession} over-cap subscribers offline, ${failed} failed, ${orphanCleanupPending} connector orphan-cleanup operation(s) pending.`;

  if (problems.length > 0) {
    const detail = `${summary} ${problems.slice(0, 5).join("; ")}`;
    console.error(`[usage] ${detail}`);
    await markJobFailed(ctx, detail);
    return { ok: false, detail };
  }

  return { ok: true, detail: summary };
}

/** The subscriptions to check, with their plan and their current usage. */
interface FupSubscription {
  id: string;
  nasDeviceId: string | null;
  radiusUsername: string;
  accessType: string;
  accountingSource: "radius" | "routeros";
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  hasLiveSession: boolean;
  latestLiveSampleAt: Date | null;
  measured: boolean;
  measurementFresh: boolean;
  measurementComplete: boolean;
  plan: {
    slug: string;
    radiusGroup: string | null;
    dataCapBytes: bigint;
    hotspotDataLimitBytes: bigint;
    maxDevices: number;
    downloadKbps: number;
    uploadKbps: number;
    radiusVendor: string;
    fairUseEnabled: boolean;
    fairUseAccess: string;
    fairUseAction: string;
    fairUseThrottleKbps: number | null;
  };
  rollups: Array<{ inputOctets: bigint; outputOctets: bigint; periodStart: Date; incomplete: boolean }>;
}

async function loadFupState(
  tenantId: string,
  radiusAvailable: boolean,
  sharedRadius: boolean,
  liveRadiusUsernames: Set<string> | null,
): Promise<FupSubscription[]> {
  return withTenant(tenantId, async (tx) => {
    const subscriptions = await tx.subscription.findMany({
      where: { status: { in: ["active", "grace"] } },
      include: {
        plan: true,
        radiusProvision: { select: { accountingSource: true } },
      },
    });

    if (subscriptions.length === 0) return [];

    const sourceFor = (subscription: (typeof subscriptions)[number]) =>
      accountingSourceForSubscription({
        requestedAuthority: subscription.authAuthority as "automatic" | "freeradius" | "router_local",
        accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
        onlineTimeLimitSeconds: subscription.plan.onlineTimeLimitSeconds,
        radiusAvailable,
        assignedNasDeviceId: subscription.nasDeviceId,
        resolvedAccountingSource: subscription.radiusProvision?.accountingSource === "radius" || subscription.radiusProvision?.accountingSource === "routeros"
          ? subscription.radiusProvision.accountingSource
          : null,
      });
    const radiusSubscriptions = subscriptions.filter((subscription) => sourceFor(subscription) === "radius");
    const localSubscriptions = subscriptions.filter((subscription) => sourceFor(subscription) === "routeros");
    const localUsernames = localSubscriptions.map((subscription) => subscription.radiusUsername);

    const earliest = subscriptions.reduce(
      (min, subscription) => subscription.currentPeriodStart < min ? subscription.currentPeriodStart : min,
      subscriptions[0]!.currentPeriodStart,
    );
    const latest = subscriptions.reduce(
      (max, subscription) => subscription.currentPeriodEnd > max ? subscription.currentPeriodEnd : max,
      subscriptions[0]!.currentPeriodEnd,
    );

    const [rollups, radiusMeasurements, localMeasurements, activeSessions] = await Promise.all([
      tx.usageRollup.findMany({
        where: { periodStart: { gte: earliest, lt: latest } },
        select: {
          subscriptionId: true,
          inputOctets: true,
          outputOctets: true,
          periodStart: true,
          incomplete: true,
        },
      }),
      radiusSubscriptions.length > 0
        ? loadUsageMeasurementState(tx, {
            tenantId,
            source: "radius",
            sharedRadius,
            requests: radiusSubscriptions.map((subscription) => ({
              username: subscription.radiusUsername,
              periodStart: subscription.currentPeriodStart,
            })),
          })
        : Promise.resolve(new Map()),
      localSubscriptions.length > 0
        ? loadUsageMeasurementState(tx, {
            tenantId,
            source: "routeros",
            sharedRadius: false,
            requests: localSubscriptions.map((subscription) => ({
              username: subscription.radiusUsername,
              periodStart: subscription.currentPeriodStart,
            })),
          })
        : Promise.resolve(new Map()),
      localUsernames.length > 0
        ? tx.networkSessionLog.findMany({
            where: { tenantId, username: { in: localUsernames }, endedAt: null },
            select: { username: true, nasDeviceId: true },
          })
        : Promise.resolve([]),
    ]);

    const measurementByUsername = new Map([...radiusMeasurements, ...localMeasurements]);
    const liveRouterIds = [...new Set(
      activeSessions.map((session) => session.nasDeviceId).filter((id): id is string => Boolean(id)),
    )];
    const routerPolls = liveRouterIds.length > 0
      ? await tx.nasDevice.findMany({
          where: { tenantId, id: { in: liveRouterIds } },
          select: { id: true, usagePolledAt: true, usagePollError: true },
        })
      : [];
    const routerPollById = new Map(routerPolls.map((router) => [router.id, router]));
    const localLiveUsernames = new Set(activeSessions.map((session) => session.username));
    const staleBefore = Date.now() - 45 * 60 * 1000;

    const bySubscription = new Map<string, FupSubscription["rollups"]>();
    for (const rollup of rollups) {
      const bucket = bySubscription.get(rollup.subscriptionId) ?? [];
      bucket.push({
        inputOctets: rollup.inputOctets,
        outputOctets: rollup.outputOctets,
        periodStart: rollup.periodStart,
        incomplete: rollup.incomplete,
      });
      bySubscription.set(rollup.subscriptionId, bucket);
    }

    return subscriptions.map((subscription) => {
      const username = subscription.radiusUsername;
      const accountingSource = sourceFor(subscription);
      const measurement = measurementByUsername.get(username);
      const latestSampleAt = measurement?.latestSampleAt ?? null;
      const hasLiveSession = accountingSource === "radius"
        ? Boolean(liveRadiusUsernames?.has(username) || measurement?.hasLiveSession)
        : localLiveUsernames.has(username);
      const latestSampleForFreshness = hasLiveSession
        ? measurement?.latestLiveSampleAt ?? null
        : latestSampleAt;
      const userRollups = bySubscription.get(subscription.id) ?? [];
      const currentPeriodRollups = userRollups.filter((rollup) =>
        rollup.periodStart >= subscription.currentPeriodStart &&
        rollup.periodStart < subscription.currentPeriodEnd
      );
      const measurementComplete = !currentPeriodRollups.some((rollup) => rollup.incomplete);
      const measured = measurementComplete && (
        currentPeriodRollups.some((rollup) => !rollup.incomplete) ||
        Boolean(latestSampleAt && latestSampleAt >= subscription.currentPeriodStart)
      );
      const routerPollsHealthy = accountingSource !== "routeros" || activeSessions
        .filter((session) => session.username === username)
        .every((session) => {
          if (!session.nasDeviceId) return false;
          const poll = routerPollById.get(session.nasDeviceId);
          return Boolean(
            poll?.usagePolledAt &&
            poll.usagePolledAt.getTime() >= staleBefore &&
            !poll.usagePollError
          );
        });

      return {
        id: subscription.id,
        nasDeviceId: subscription.nasDeviceId,
        radiusUsername: username,
        accessType: subscription.accessType,
        accountingSource,
        currentPeriodStart: subscription.currentPeriodStart,
        currentPeriodEnd: subscription.currentPeriodEnd,
        hasLiveSession,
        latestLiveSampleAt: measurement?.latestLiveSampleAt ?? null,
        measured,
        measurementComplete,
        measurementFresh: isUsageMeasurementFresh({
          hasLiveSession,
          latestSampleAt: latestSampleForFreshness,
          now: new Date(),
          maxAgeMs: 45 * 60 * 1000,
          routerPollsHealthy,
        }),
        plan: {
          slug: subscription.plan.slug,
          radiusGroup: subscription.plan.radiusGroup,
          dataCapBytes: subscription.plan.dataCapBytes,
          hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes,
          maxDevices: subscription.plan.maxDevices,
          downloadKbps: subscription.plan.downloadKbps,
          uploadKbps: subscription.plan.uploadKbps,
          radiusVendor: subscription.plan.radiusVendor,
          fairUseEnabled: subscription.plan.fairUseEnabled,
          fairUseAccess: subscription.plan.fairUseAccess,
          fairUseAction: subscription.plan.fairUseAction,
          fairUseThrottleKbps: subscription.plan.fairUseThrottleKbps,
        },
        rollups: userRollups,
      };
    });
  });
}

/** The attributes last sent to a subscriber's NAS. */
async function readAppliedAttributes(
  tenantId: string,
  subscriptionId: string,
): Promise<{
  attributes: Array<{ attribute: string; value: string }>;
  appliedAt: Date | null;
  state: string;
  lastError: string | null;
} | null> {
  return withTenant(tenantId, async (tx) => {
    const state = await tx.fairUseEnforcementState.findUnique({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      select: { attributes: true, appliedAt: true, state: true, lastError: true },
    });

    if (!state) return null;
    if (!Array.isArray(state.attributes)) return null;

    return {
      attributes: state.attributes as Array<{ attribute: string; value: string }>,
      appliedAt: state.appliedAt,
      state: state.state,
      lastError: state.lastError,
    };
  });
}

/** Record the fair-use attributes successfully applied to the subscriber. */
async function recordThrottle(
  tenantId: string,
  subscriptionId: string,
  attributes: Array<{ attribute: string; value: string }>,
  appliedAt: Date,
): Promise<void> {
  // This function is called only after the adapter has successfully applied
  // or restored the requested state. A verified success clears prior failed
  // or degraded state instead of leaving a permanent failure marker behind.
  await withTenant(tenantId, async (tx) => {
    await tx.fairUseEnforcementState.upsert({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      create: {
        tenantId,
        subscriptionId,
        attributes,
        state: "applied",
        appliedAt,
        lastError: null,
      },
      update: {
        attributes,
        appliedAt,
        state: "applied",
        lastError: null,
      },
    });
  });
}

interface ConnectorFairUseBinding {
  connectorId: string;
  nasDeviceId: string;
  connector: {
    version: string | null;
    status: string;
    lastSeenAt: Date | null;
    tokenExpiresAt: Date;
    revokedAt: Date | null;
  };
}

function supportsQueueReconcile(version: string | null): boolean {
  const match = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 2);
}

/**
 * Queue one deterministic desired-state operation per bound router. The
 * enforcement state is applied only after every router returns a matching
 * read-back; merely creating an operation is never counted as enforcement.
 */
async function reconcileConnectorFairUseQueues(params: {
  tenantId: string;
  subscriptionId: string;
  username: string;
  bindings: ConnectorFairUseBinding[];
  targetsByRouter: Map<string, string[]>;
  exceeded: boolean;
  downloadKbps: number;
  uploadKbps: number;
  restoreAttributes: Array<{ attribute: string; value: string }>;
  now: Date;
}): Promise<{ status: "applied" | "pending" | "failed"; reason: string }> {
  if (params.bindings.length === 0) {
    return { status: "failed", reason: "No active connector binding is available for the subscriber's router." };
  }

  const stale = params.bindings.find((binding) => {
    const connector = binding.connector;
    return connector.status !== "online" ||
      connector.revokedAt !== null ||
      connector.tokenExpiresAt <= params.now ||
      connector.lastSeenAt === null ||
      params.now.getTime() - connector.lastSeenAt.getTime() > 120_000;
  });
  if (stale) {
    return { status: "failed", reason: `Connector for router ${stale.nasDeviceId} is offline or stale; no queue write was requested.` };
  }
  const unsupported = params.bindings.find((binding) => !supportsQueueReconcile(binding.connector.version));
  if (unsupported) {
    return { status: "failed", reason: `Connector update required: fair-use queue reconciliation requires v1.2.0 or later on router ${unsupported.nasDeviceId}.` };
  }

  const maxLimit = maxLimitString(params.downloadKbps, params.uploadKbps);
  const byRouter = params.bindings.map((binding) => {
    const targets = params.exceeded
      ? params.targetsByRouter.get(binding.nasDeviceId) ?? []
      : [];
    const desiredQueues = targets.map((target) => ({
      name: localFupQueueName(params.username, target, params.tenantId),
      target,
      maxLimit,
      comment: localFupQueueComment(params.tenantId, params.username, target),
    })).sort((a, b) => a.target.localeCompare(b.target));
    if (desiredQueues.length > 10) {
      throw new Error(`Subscriber ${params.username} has more than ten live queue targets on router ${binding.nasDeviceId}.`);
    }
    return { binding, desiredQueues };
  }).sort((a, b) => a.binding.nasDeviceId.localeCompare(b.binding.nasDeviceId));

  const fingerprint = createHash("sha256")
    .update(JSON.stringify(byRouter.map(({ binding, desiredQueues }) => ({
      routerId: binding.nasDeviceId,
      desiredQueues,
    }))))
    .digest("hex")
    .slice(0, 32);

  const baseKeys = byRouter.map(({ binding }) =>
    `fup-queue:${params.subscriptionId}:${binding.nasDeviceId}:${fingerprint}`,
  );
  const prior = await withTenant(params.tenantId, (tx) =>
    tx.networkConnectorOperation.findMany({
      where: {
        tenantId: params.tenantId,
        OR: baseKeys.map((baseKey) => ({ idempotencyKey: { startsWith: baseKey } })),
      },
      select: {
        id: true,
        operation: true,
        status: true,
        idempotencyKey: true,
        result: true,
        errorCode: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
  );
  const selectedKeys = new Map<string, string>();
  const retryBucket = Math.floor(params.now.getTime() / (15 * 60 * 1000));
  for (const baseKey of baseKeys) {
    const existing = prior.filter((row) => row.idempotencyKey === baseKey || row.idempotencyKey.startsWith(`${baseKey}:retry:`));
    const latest = existing[0];
    if (!latest) {
      selectedKeys.set(baseKey, baseKey);
      continue;
    }
    const storedResult = ConnectorStoredQueueResultSchema.safeParse(latest.result);
    const invalidSuccess = latest.status === "succeeded" &&
      (!storedResult.success || storedResult.data.operationId !== latest.id ||
       storedResult.data.operation !== "router.queue.simple.reconcile");
    const terminal = latest.status === "failed" || latest.status === "cancelled" ||
      latest.expiresAt <= params.now || invalidSuccess;
    if (!terminal) {
      selectedKeys.set(baseKey, latest.idempotencyKey);
      continue;
    }
    const retryKey = `${baseKey}:retry:${retryBucket}`;
    selectedKeys.set(baseKey, retryKey);
  }

  const operations: Prisma.NetworkConnectorOperationCreateManyInput[] = byRouter.map(
    ({ binding, desiredQueues }, index) => ({
      tenantId: params.tenantId,
      connectorId: binding.connectorId,
      nasDeviceId: binding.nasDeviceId,
      operation: "router.queue.simple.reconcile",
      input: {
        tenantId: params.tenantId,
        username: params.username,
        desiredQueues,
      } as Prisma.InputJsonValue,
      status: "pending",
      idempotencyKey: selectedKeys.get(baseKeys[index]!)!,
      maxAttempts: 3,
      expiresAt: new Date(params.now.getTime() + 10 * 60 * 1000),
    }),
  );

  const keys = operations.map((operation) => operation.idempotencyKey);
  await withTenant(params.tenantId, (tx) =>
    tx.networkConnectorOperation.createMany({
      data: operations,
      skipDuplicates: true,
    }),
  );
  const persisted = await withTenant(params.tenantId, (tx) =>
    tx.networkConnectorOperation.findMany({
      where: { tenantId: params.tenantId, idempotencyKey: { in: keys } },
      select: {
        id: true,
        operation: true,
        status: true,
        idempotencyKey: true,
        result: true,
        errorCode: true,
      },
    }),
  );
  const byKey = new Map(persisted.map((operation) => [operation.idempotencyKey, operation]));

  let pending = false;
  for (const { binding, desiredQueues } of byRouter) {
    const baseKey = `fup-queue:${params.subscriptionId}:${binding.nasDeviceId}:${fingerprint}`;
    const key = selectedKeys.get(baseKey) ?? baseKey;
    const operation = byKey.get(key);
    if (!operation) {
      pending = true;
      continue;
    }
    if (operation.operation !== "router.queue.simple.reconcile") {
      return { status: "failed", reason: "A queued fair-use operation did not match the expected operation type." };
    }
    if (operation.status === "failed" || operation.status === "cancelled") {
      return { status: "failed", reason: `Router ${binding.nasDeviceId} rejected fair-use reconciliation (${operation.errorCode ?? "unknown_error"}).` };
    }
    if (operation.status !== "succeeded") {
      pending = true;
      continue;
    }

    const parsed = ConnectorStoredQueueResultSchema.safeParse(operation.result);
    if (!parsed.success ||
        parsed.data.operationId !== operation.id ||
        parsed.data.operation !== "router.queue.simple.reconcile") {
      return { status: "failed", reason: `Router ${binding.nasDeviceId} returned an invalid fair-use queue read-back.` };
    }
    const actual = parsed.data.data.queues
      .map(({ name, target, maxLimit: rate, comment }) => ({ name, target, maxLimit: rate, comment }))
      .sort((a, b) => a.target.localeCompare(b.target));
    const expected = [...desiredQueues].sort((a, b) => a.target.localeCompare(b.target));
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return { status: "failed", reason: `Router ${binding.nasDeviceId} read-back did not match the complete desired fair-use queue set.` };
    }
  }

  if (pending) {
    return { status: "pending", reason: "Waiting for every site connector to confirm the desired fair-use queue set by RouterOS read-back." };
  }

  const hasDesiredQueues = byRouter.some(({ desiredQueues }) => desiredQueues.length > 0);
  const attributes = params.exceeded && hasDesiredQueues
    ? [{
        attribute: "Tenvik-Connector-Queue",
        value: `${params.downloadKbps}/${params.uploadKbps}`,
      }]
    : params.restoreAttributes;
  await recordThrottle(params.tenantId, params.subscriptionId, attributes, params.now);
  return { status: "applied", reason: "Every connector confirmed the desired fair-use queue set by RouterOS read-back." };
}

/**
 * Ask each online site connector to remove only Tenvik fair-use queues whose
 * tenant-owned subscriber is no longer active. The connector decodes the
 * owner from the exact comment marker and verifies the remaining orphan count.
 */
async function reconcileConnectorFairUseOrphans(params: {
  tenantId: string;
  bindings: ConnectorFairUseBinding[];
  activeUsernames: string[];
  now: Date;
}): Promise<{ failed: string[]; pending: number }> {
  const failed: string[] = [];
  const activeOwnerHashes = [...new Set(params.activeUsernames.map((username) =>
    createHash("sha256").update(username).digest("base64url").slice(0, 16),
  ))].sort((a, b) => a.localeCompare(b));
  if (activeOwnerHashes.length > 6000) {
    return { failed: ["Connector fair-use orphan cleanup was skipped because the active owner set exceeds the safe 6,000-hash poll payload limit."], pending: 0 };
  }

  const unavailable = params.bindings.find((binding) => {
    const connector = binding.connector;
    return connector.status !== "online" ||
      connector.revokedAt !== null ||
      connector.tokenExpiresAt <= params.now ||
      connector.lastSeenAt === null ||
      params.now.getTime() - connector.lastSeenAt.getTime() > 120_000 ||
      !supportsQueueReconcile(connector.version);
  });
  if (unavailable) {
    return { failed: [`Connector for router ${unavailable.nasDeviceId} is offline, stale or requires v1.2.0; orphan queues were not changed.`], pending: 0 };
  }

  const fingerprint = createHash("sha256")
    .update(JSON.stringify(activeOwnerHashes))
    .digest("hex")
    .slice(0, 32);
  const cleanupBucket = Math.floor(params.now.getTime() / (15 * 60 * 1000));
  const baseKeys = params.bindings.map((binding) =>
    `fup-orphan-cleanup:${binding.nasDeviceId}:${fingerprint}:${cleanupBucket}`,
  );
  const prior = await withTenant(params.tenantId, (tx) =>
    tx.networkConnectorOperation.findMany({
      where: {
        tenantId: params.tenantId,
        OR: baseKeys.map((baseKey) => ({ idempotencyKey: { startsWith: baseKey } })),
      },
      select: {
        id: true,
        status: true,
        idempotencyKey: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
  );
  const retryBucket = Math.floor(params.now.getTime() / (15 * 60 * 1000));
  const selectedKeys = new Map<string, string>();
  for (const baseKey of baseKeys) {
    const existing = prior.filter((row) =>
      row.idempotencyKey === baseKey || row.idempotencyKey.startsWith(`${baseKey}:retry:`),
    );
    const latest = existing[0];
    if (!latest) {
      selectedKeys.set(baseKey, baseKey);
    } else if (
      latest.status === "failed" ||
      latest.status === "cancelled" ||
      latest.expiresAt <= params.now
    ) {
      selectedKeys.set(baseKey, `${baseKey}:retry:${retryBucket}`);
    } else {
      selectedKeys.set(baseKey, latest.idempotencyKey);
    }
  }

  const operations: Prisma.NetworkConnectorOperationCreateManyInput[] = params.bindings.map(
    (binding, index) => ({
      tenantId: params.tenantId,
      connectorId: binding.connectorId,
      nasDeviceId: binding.nasDeviceId,
      operation: "router.queue.simple.cleanup-orphans",
      input: { tenantId: params.tenantId, activeOwnerHashes } as Prisma.InputJsonValue,
      status: "pending",
      idempotencyKey: selectedKeys.get(baseKeys[index]!)!,
      maxAttempts: 3,
      expiresAt: new Date(params.now.getTime() + 10 * 60 * 1000),
    }),
  );
  const keys = operations.map((operation) => operation.idempotencyKey);
  await withTenant(params.tenantId, (tx) =>
    tx.networkConnectorOperation.createMany({ data: operations, skipDuplicates: true }),
  );
  const persisted = await withTenant(params.tenantId, (tx) =>
    tx.networkConnectorOperation.findMany({
      where: { tenantId: params.tenantId, idempotencyKey: { in: keys } },
      select: {
        id: true,
        operation: true,
        status: true,
        idempotencyKey: true,
        result: true,
        errorCode: true,
      },
    }),
  );
  const byKey = new Map(persisted.map((operation) => [operation.idempotencyKey, operation]));
  let pending = 0;

  for (const binding of params.bindings) {
    const baseKey = `fup-orphan-cleanup:${binding.nasDeviceId}:${fingerprint}:${cleanupBucket}`;
    const key = selectedKeys.get(baseKey) ?? baseKey;
    const operation = byKey.get(key);
    if (!operation) {
      failed.push(`Router ${binding.nasDeviceId}: orphan cleanup operation was not persisted.`);
      continue;
    }
    if (operation.operation !== "router.queue.simple.cleanup-orphans") {
      failed.push(`Router ${binding.nasDeviceId}: orphan cleanup operation type did not match.`);
      continue;
    }
    if (operation.status === "failed" || operation.status === "cancelled") {
      failed.push(`Router ${binding.nasDeviceId}: orphan cleanup failed (${operation.errorCode ?? "unknown_error"}).`);
      continue;
    }
    if (operation.status !== "succeeded") {
      pending++;
      continue;
    }

    const parsed = ConnectorStoredQueueCleanupResultSchema.safeParse(operation.result);
    if (!parsed.success || parsed.data.operationId !== operation.id ||
        parsed.data.operation !== "router.queue.simple.cleanup-orphans" ||
        parsed.data.data.remainingOrphans !== 0) {
      failed.push(`Router ${binding.nasDeviceId}: orphan cleanup read-back did not confirm a clean tenant queue set.`);
    }
  }

  return { failed, pending };
}

async function recordConnectorFupPending(
  tenantId: string,
  subscriptionId: string,
  reason: string,
): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const existing = await tx.fairUseEnforcementState.findUnique({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      select: { state: true },
    });
    await tx.fairUseEnforcementState.upsert({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      create: {
        tenantId,
        subscriptionId,
        attributes: [],
        state: "pending",
        appliedAt: null,
        lastError: reason,
        attempts: 1,
      },
      update: {
        state: existing?.state === "failed" ? "failed" : "pending",
        lastError: reason,
        attempts: { increment: 1 },
      },
    });
  });
}

/** Record that remote queue writes are not yet available for a connector-managed router. */
async function recordConnectorFupUnavailable(
  tenantId: string,
  subscriptionId: string,
  reason: string,
): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const existing = await tx.fairUseEnforcementState.findUnique({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      select: { state: true },
    });
    await tx.fairUseEnforcementState.upsert({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      create: {
        tenantId,
        subscriptionId,
        attributes: [],
        state: "degraded",
        appliedAt: null,
        lastError: reason,
        attempts: 1,
      },
      update: {
        state: existing?.state === "failed" ? "failed" : "degraded",
        lastError: reason,
        attempts: { increment: 1 },
      },
    });
  });
}

/** Record a local fair-use throttle as degraded when RouterOS bypasses queues. */
async function recordThrottleFailure(
  tenantId: string,
  subscriptionId: string,
  reason: string,
): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const existing = await tx.fairUseEnforcementState.findUnique({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      select: { state: true, lastError: true },
    });
    const state = existing?.state === "failed" ? "failed" : "degraded";
    const detail = "Fair-use degraded: FastTrack is enabled. " + reason;

    await tx.fairUseEnforcementState.upsert({
      where: { tenantId_subscriptionId: { tenantId, subscriptionId } },
      create: {
        tenantId,
        subscriptionId,
        attributes: [],
        state: "degraded",
        appliedAt: null,
        lastError: detail,
        attempts: 1,
      },
      update: {
        state,
        lastError: mergeFastTrackDegradation(existing?.lastError, detail),
        attempts: { increment: 1 },
      },
    });
  });
}

/** Do two attribute lists say the same thing? */
function sameAttributes(
  a: Array<{ attribute: string; value: string }>,
  b: Array<{ attribute: string; value: string }>,
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (item, index) =>
      item.attribute === b[index]?.attribute && item.value === b[index]?.value,
  );
}

/** The NAS device that serves a given address. */
function deviceFor(devices: NasTarget[], address: string | null) {
  if (!address) return undefined;

  const wanted = address.trim().toLowerCase();

  return (
    devices.find((d) => (d.ipAddress ?? "").trim().toLowerCase() === wanted) ??
    devices.find((d) => d.nasName.trim().toLowerCase() === wanted)
  );
}

// ---------------------------------------------------------------------------
// CoA transport (RFC 5176)
// ---------------------------------------------------------------------------

const RADIUS_ATTR_USER_NAME = 1;
const RADIUS_ATTR_NAS_IP_ADDRESS = 4;
const RADIUS_ATTR_SESSION_TIMEOUT = 27;
const RADIUS_ATTR_NAS_IDENTIFIER = 32;
const RADIUS_ATTR_ACCT_SESSION_ID = 44;

const VENDOR_MIKROTIK = 14988;
const VENDOR_WISPR = 14122;
const VENDOR_CISCO = 9;

export interface CoaResult {
  ok: boolean;
  /** The RADIUS response code: 44 (ACK) or 45 (NAK). */
  code?: number;
  error?: string;
}

function encodeCoaAttribute(name: string, value: string): DynamicAuthorizationAttribute {
  if (name === "User-Name") return { type: RADIUS_ATTR_USER_NAME, value };
  if (name === "NAS-IP-Address") return { type: RADIUS_ATTR_NAS_IP_ADDRESS, value: radiusIpv4Attribute(RADIUS_ATTR_NAS_IP_ADDRESS, value).subarray(2) };
  if (name === "NAS-Identifier") return { type: RADIUS_ATTR_NAS_IDENTIFIER, value };
  if (name === "Acct-Session-Id") return { type: RADIUS_ATTR_ACCT_SESSION_ID, value };
  if (name === "Session-Timeout") {
    const seconds = Number(value);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 0xffffffff) {
      throw new Error(`Invalid Session-Timeout value: ${value}`);
    }
    const payload = Buffer.alloc(4);
    payload.writeUInt32BE(seconds);
    return { type: RADIUS_ATTR_SESSION_TIMEOUT, value: payload };
  }

  const vendor = name === "Mikrotik-Rate-Limit"
    ? { vendorId: VENDOR_MIKROTIK, vendorType: 8 }
    : name === "WISPr-Bandwidth-Max-Down"
      ? { vendorId: VENDOR_WISPR, vendorType: 8 }
      : name === "WISPr-Bandwidth-Max-Up"
        ? { vendorId: VENDOR_WISPR, vendorType: 7 }
        : name === "Cisco-AVPair-Attribute-Desc"
          ? { vendorId: VENDOR_CISCO, vendorType: 1 }
          : null;

  if (!vendor) throw new Error(`Unknown RADIUS attribute for CoA: ${name}`);
  return { ...vendor, value };
}

/** Build a standards-compliant CoA-Request with a request authenticator. */
export function buildCoaRequest(params: {
  username: string;
  sessionId: string;
  nasIp: string;
  secret: string;
  attributes: Array<{ attribute: string; value: string }>;
  identifier?: number;
}): { packet: Buffer; requestAuthenticator: Buffer; identifier: number; code: number } {
  const attributes = [
    { type: RADIUS_ATTR_USER_NAME, value: params.username } as DynamicAuthorizationAttribute,
    { type: RADIUS_ATTR_ACCT_SESSION_ID, value: params.sessionId.replace(/^0x/i, "").toLowerCase() } as DynamicAuthorizationAttribute,
    { type: RADIUS_ATTR_NAS_IP_ADDRESS, value: radiusIpv4Attribute(RADIUS_ATTR_NAS_IP_ADDRESS, params.nasIp).subarray(2) } as DynamicAuthorizationAttribute,
    ...params.attributes
      .filter((attribute) => attribute.attribute !== "Acct-Session-Id")
      .map((attribute) => encodeCoaAttribute(attribute.attribute, attribute.value)),
  ];

  const request = buildDynamicAuthorizationRequest({
    code: RADIUS_COA_REQUEST,
    identifier: params.identifier ?? Math.floor(Math.random() * 256),
    attributes,
    secret: params.secret,
  });
  return {
    packet: request.packet,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier,
    code: request.code,
  };
}

/** Push a throttle to the owning NAS and accept only an authenticated CoA-ACK. */
export async function sendCoa(
  target: { host: string; nasIp: string; port: number; secret: string },
  throttle: CoaThrottle,
): Promise<CoaResult> {
  let built: ReturnType<typeof buildCoaRequest>;
  try {
    built = buildCoaRequest({
      username: throttle.username,
      sessionId: throttle.sessionId,
      nasIp: target.nasIp,
      secret: target.secret,
      attributes: throttle.attributes,
    });
  } catch (error) {
    return { ok: false, error: message(error) };
  }

  const request: DynamicAuthorizationRequest = {
    packet: built.packet,
    requestAuthenticator: built.requestAuthenticator,
    identifier: built.identifier,
    code: RADIUS_COA_REQUEST,
  };
  const result = await sendDynamicAuthorizationRequest({
    request,
    host: target.host,
    port: target.port,
    secret: target.secret,
    timeoutMs: COA_TIMEOUT_MS,
  });
  return {
    ok: result.ok,
    code: result.code ?? undefined,
    error: result.error,
  };
}

// ---------------------------------------------------------------------------
// Failure handling
// ---------------------------------------------------------------------------

/**
 * Report a failure that the operator has to see.
 *
 * The job is marked failed with the reason, the reason is logged, and the
 * handler reports `ok: false` so the dispatcher can put its own retry
 * policy on top. A job that cannot run is not a job that succeeded.
 */
async function degrade(ctx: JobContext, reason: string): Promise<JobResult> {
  console.error(`[usage] ${reason}`);
  await markJobFailed(ctx, reason);
  return { ok: false, detail: reason };
}

/**
 * Record a handler failure while preserving the current lease.
 *
 * The dispatcher owns the status transition and retry policy. Changing the
 * status here would invalidate the lease before the dispatcher can apply
 * its backoff, so this writes only the diagnostic message.
 */
async function markJobFailed(ctx: JobContext, reason: string): Promise<void> {
  try {
    await withTenant(ctx.tenantId, (tx) =>
      tx.jobQueue.updateMany({
        where: {
          id: ctx.jobId,
          status: "running",
          ...(ctx.lockToken ? { lockToken: ctx.lockToken } : {}),
        },
        data: {
          lastError: reason.slice(0, 2000),
        },
      }),
    );
  } catch (error) {
    console.error(
      `[usage] job ${ctx.jobId} failure detail could not be recorded: ${message(error)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** An integer from the environment, or the fallback when it is not usable. */
function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

registerJobHandler(INGEST_USAGE_JOB, ingestUsage);
registerJobHandler(FUP_ENFORCE_JOB, fupEnforce);
