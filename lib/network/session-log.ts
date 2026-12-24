import { Prisma } from "@prisma/client";
import { withTenant } from "@/lib/db";
import { isSharedRadiusDatabase, radiusUsernameFor } from "@/lib/radius/username";
import { RouterOsClient, type RouterOsReply } from "./routeros";
import { directRouterAccessFailure } from "./router-target";

/**
 * Session logging with MAC, IP and access type.
 *
 * The operator questions this answers are the ordinary ones:
 *
 *   "Who is using this IP right now?"
 *   "Which MAC was on that account last night?"
 *   "How much did hotspot traffic move this month, versus PPPoE?"
 *
 * Two sources feed the same table, and both are normalised into one shape:
 *
 *   - RADIUS accounting, where the MAC arrives as the caller-id for PPPoE
 *     and the Framed-IP-Address gives the address.
 *   - RouterOS, where PPPoE sessions expose `caller-id` and hotspot
 *     sessions expose `mac-address`.
 *
 * The distinction that matters is `accessType`. A hotspot session and a
 * PPPoE session are billed differently, provisioned differently and fail
 * differently, so they are never merged into one undifferentiated list.
 */

export type AccessType = "pppoe" | "hotspot" | "unknown";

export interface NormalisedSession {
  accessType: AccessType;
  username: string | null;
  macAddress: string | null;
  ipAddress: string | null;
  sessionKey: string | null;
  bytesIn: bigint;
  bytesOut: bigint;
  seconds: bigint;
  startedAt: Date;
  /** Timestamp of this access-type snapshot when sources were polled separately. */
  sampledAt?: Date;
}

/**
 * Map both the platform username and the actual NAS username to the
 * subscription. Shared FreeRADIUS tenants present the tenant-prefixed name
 * to RouterOS, while tenant-owned RADIUS and local-auth routers use the
 * platform username unchanged.
 */
export function sessionSubscriberIdMap(
  tenantId: string,
  subscriptions: readonly { id: string; radiusUsername: string }[],
  sharedRadius: boolean,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const subscription of subscriptions) {
    const username = subscription.radiusUsername.toLowerCase();
    result.set(username, subscription.id);
    result.set(
      radiusUsernameFor(tenantId, subscription.radiusUsername, sharedRadius).toLowerCase(),
      subscription.id,
    );
  }
  return result;
}

/** RouterOS uptime strings: "1w3d4h5m6s", "3d4h5m6s", "45s". */
export function parseRouterOsUptime(value: string | undefined): bigint {
  const raw = value?.trim() ?? "";
  const match = /^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  if (!match || !match.slice(1).some(Boolean)) {
    throw new Error("RouterOS session response is missing a valid uptime value");
  }

  const [, weeks, days, hours, minutes, seconds] = match;
  return (
    BigInt(weeks ?? "0") * 604800n +
    BigInt(days ?? "0") * 86400n +
    BigInt(hours ?? "0") * 3600n +
    BigInt(minutes ?? "0") * 60n +
    BigInt(seconds ?? "0")
  );
}

/** RouterOS reports traffic as "in/out" in one field. */
export function parseRouterOsBytes(
  value: string | undefined,
): { bytesIn: bigint; bytesOut: bigint } {
  const parts = value?.split("/") ?? [];
  if (parts.length !== 2 || !parts.every((part) => /^\d+$/.test(part.trim()))) {
    throw new Error("RouterOS session response is missing a valid bytes-in/bytes-out pair");
  }

  return {
    bytesIn: BigInt(parts[0]!.trim()),
    bytesOut: BigInt(parts[1]!.trim()),
  };
}

/** Normalise a MAC to upper-case colon form, or null if it is not one. */
export function normaliseMac(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value.trim().toUpperCase().replace(/-/g, ":");
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned) ? cleaned : null;
}

/**
 * Turn RouterOS session rows into normalised sessions.
 *
 * `kind` is decided by the caller, not guessed from the row, because
 * RouterOS gives the two lists from two different endpoints and the
 * endpoint is the authoritative answer.
 */
export function normaliseRouterOsSessions(
  rows: RouterOsReply[],
  kind: "pppoe" | "hotspot",
  options: { now?: Date } = {},
): NormalisedSession[] {
  const now = options.now ?? new Date();

  return rows.map((row) => {
    const seconds = parseRouterOsUptime(row["uptime"]);

    // PPPoE exposes the MAC as caller-id; hotspot exposes mac-address.
    const mac =
      normaliseMac(row["caller-id"]) ?? normaliseMac(row["mac-address"]);

    // Hotspot may expose separate counters instead of the PPPoE pair.
    // Do not require the combined field when both separate fields are present.
    const hasSeparateHotspotCounters =
      kind === "hotspot" &&
      (row["bytes-in"] !== undefined || row["bytes-out"] !== undefined);
    // RouterOS omits the byte counters on freshly connected sessions and
    // when accounting is disabled. Default those to 0 instead of throwing
    // so the connection panel and scans still report the live session.
    // Malformed present values still throw (data-integrity issue).
    const pair = hasSeparateHotspotCounters
      ? null
      : row["bytes"] !== undefined
        ? parseRouterOsBytes(row["bytes"])
        : { bytesIn: 0n, bytesOut: 0n };
    const parseCounter = (raw: string | undefined, field: string): bigint => {
      const cleaned = raw?.trim() ?? "";
      if (!/^\d+$/.test(cleaned)) {
        throw new Error(`RouterOS session response is missing a valid ${field} counter`);
      }
      return BigInt(cleaned);
    };
    const bytesIn = hasSeparateHotspotCounters
      ? parseCounter(row["bytes-in"], "bytes-in")
      : pair!.bytesIn;
    const bytesOut = hasSeparateHotspotCounters
      ? parseCounter(row["bytes-out"], "bytes-out")
      : pair!.bytesOut;
    const username = row["name"] ?? row["user"] ?? null;
    const sessionKey = row[".id"] ?? row["acct-session-id"] ?? null;
    if (!username || !sessionKey) {
      throw new Error("RouterOS session response is missing a username or stable session id");
    }
    const secondsNumber = Number(seconds);
    if (!Number.isSafeInteger(secondsNumber)) {
      throw new Error("RouterOS session uptime is outside the supported range");
    }

    return {
      accessType: kind,
      username,
      macAddress: mac,
      ipAddress: row["address"] ?? row["framed-ip-address"] ?? null,
      sessionKey,
      bytesIn,
      bytesOut,
      seconds,
      // RouterOS gives uptime, not a start timestamp, so the start is
      // derived. It is accurate to the second, which is what the operator
      // needs, and it is corrected when the session is closed.
      startedAt: new Date(now.getTime() - secondsNumber * 1000),
    };
  });
}

/**
 * Normalise a RADIUS accounting record.
 *
 * `caller-id` carries the MAC for PPPoE. Hotspot sessions authenticated
 * through RADIUS carry the MAC in the Called-Station-Id, which arrives
 * already prefixed with the MAC.
 */
export function normaliseRadiusSession(
  record: {
    username?: string | null;
    sessionId?: string | null;
    calledStationId?: string | null;
    framedIpAddress?: string | null;
    inputOctets?: bigint | null;
    outputOctets?: bigint | null;
    sessionTime?: bigint | null;
    startTime?: Date | null;
  },
  accessType: AccessType,
): NormalisedSession {
  const called = record.calledStationId ?? "";
  const macFromCalled = normaliseMac(
    called.includes(":") ? called.split(":").slice(-2).join(":") : called,
  );

  return {
    accessType,
    username: record.username ?? null,
    macAddress: macFromCalled,
    ipAddress: record.framedIpAddress ?? null,
    sessionKey: record.sessionId ?? null,
    bytesIn: record.inputOctets ?? 0n,
    bytesOut: record.outputOctets ?? 0n,
    seconds: record.sessionTime ?? 0n,
    startedAt: record.startTime ?? new Date(),
  };
}

/**
 * Write sessions into the log, without double counting.
 *
 * The session key is the identity: a router polled every minute reports the
 * same session key with a larger byte counter. The row is updated, not
 * inserted again.
 */
export async function recordSessions(
  tenantId: string,
  sessions: NormalisedSession[],
  options: {
    nasDeviceId?: string;
    subscriberIds?: Map<string, string>;
    sampledAt?: Date;
  } = {},
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  const sampledAt = options.sampledAt ?? new Date();

  await withTenant(tenantId, async (tx) => {
    const counterSamples: Array<{
      tenantId: string;
      source: string;
      sourceKey: string;
      username: string;
      nasAddress: string | null;
      sessionKey: string;
      sessionStartedAt: Date;
      sampledAt: Date;
      inputOctets: bigint;
      outputOctets: bigint;
      sessionSeconds: bigint;
      isBaseline: boolean;
      isFreshnessSample: boolean;
    }> = [];
    const seenSessionKeys = new Set(
      sessions
        .filter((session) => session.sessionKey)
        .map((session) => `${session.accessType}:${session.sessionKey}`),
    );

    for (const session of sessions) {
      const sessionSampledAt = session.sampledAt ?? sampledAt;
      const subscriberId = session.username
        ? (options.subscriberIds?.get(session.username.toLowerCase()) ?? null)
        : null;

      const existing = session.sessionKey
        ? await tx.networkSessionLog.findFirst({
            where: {
              tenantId,
              ...(options.nasDeviceId ? { nasDeviceId: options.nasDeviceId } : {}),
              accessType: session.accessType,
              sessionKey: session.sessionKey,
              endedAt: null,
            },
            select: {
              id: true,
              startedAt: true,
              bytesIn: true,
              bytesOut: true,
              seconds: true,
            },
          })
        : null;

      const sessionRestarted = existing !== null && (
        session.seconds < existing.seconds ||
        Math.abs(session.startedAt.getTime() - existing.startedAt.getTime()) > 2000
      );

      if (existing && !sessionRestarted) {
        await tx.networkSessionLog.update({
          where: { id: existing.id },
          data: {
            bytesIn: session.bytesIn,
            bytesOut: session.bytesOut,
            seconds: session.seconds,
            macAddress: session.macAddress,
            ipAddress: session.ipAddress,
            ...(subscriberId ? { subscriberId } : {}),
          },
        });
        if (session.sessionKey && options.nasDeviceId) {
          const sourceKey = [
            options.nasDeviceId,
            session.accessType,
            session.sessionKey,
            existing.startedAt.toISOString(),
          ].join(":");
          counterSamples.push(
            {
              tenantId,
              source: "routeros",
              sourceKey,
              username: session.username ?? "",
              nasAddress: null,
              sessionKey: session.sessionKey,
              sessionStartedAt: existing.startedAt,
              sampledAt: existing.startedAt,
              inputOctets: 0n,
              outputOctets: 0n,
              sessionSeconds: 0n,
              isBaseline: true,
              isFreshnessSample: false,
            },
            {
              tenantId,
              source: "routeros",
              sourceKey,
              username: session.username ?? "",
              nasAddress: null,
              sessionKey: session.sessionKey,
              sessionStartedAt: existing.startedAt,
              sampledAt: sessionSampledAt,
              inputOctets: session.bytesIn,
              outputOctets: session.bytesOut,
              sessionSeconds: session.seconds,
              isBaseline: false,
              isFreshnessSample: true,
            },
          );
        }
        updated++;
        continue;
      }

      if (existing && sessionRestarted) {
        // RouterOS may recycle an internal session id after a reconnect.
        // A decreasing uptime or a materially different derived start time
        // means this is a new session. Byte-only counter resets stay on the
        // same session and are marked estimated by the delta calculator.
        await tx.networkSessionLog.update({
          where: { id: existing.id },
          data: { endedAt: sessionSampledAt },
        });
        const previousSourceKey = [
          options.nasDeviceId,
          session.accessType,
          session.sessionKey,
          existing.startedAt.toISOString(),
        ].join(":");
        const lastSample = await tx.usageCounterSample.findFirst({
          where: {
            tenantId,
            source: "routeros",
            sourceKey: previousSourceKey,
            sessionEndedAt: null,
          },
          orderBy: { sampledAt: "desc" },
          select: { id: true },
        });
        if (lastSample) {
          await tx.usageCounterSample.update({
            where: { id: lastSample.id },
            data: { sessionEndedAt: sessionSampledAt, isIncomplete: true },
          });
        }
      }

      const created = await tx.networkSessionLog.create({
        data: {
          tenantId,
          subscriberId,
          nasDeviceId: options.nasDeviceId ?? null,
          accessType: session.accessType,
          macAddress: session.macAddress,
          ipAddress: session.ipAddress,
          sessionKey: session.sessionKey,
          username: session.username,
          bytesIn: session.bytesIn,
          bytesOut: session.bytesOut,
          seconds: session.seconds,
          startedAt: session.startedAt,
        },
      });
      if (session.sessionKey && options.nasDeviceId) {
        const sourceKey = [
          options.nasDeviceId,
          session.accessType,
          session.sessionKey,
          created.startedAt.toISOString(),
        ].join(":");
        counterSamples.push(
          {
            tenantId,
            source: "routeros",
            sourceKey,
            username: session.username ?? "",
            nasAddress: null,
            sessionKey: session.sessionKey,
            sessionStartedAt: created.startedAt,
            sampledAt: created.startedAt,
            inputOctets: 0n,
            outputOctets: 0n,
            sessionSeconds: 0n,
            isBaseline: true,
            isFreshnessSample: false,
          },
          {
            tenantId,
            source: "routeros",
            sourceKey,
            username: session.username ?? "",
            nasAddress: null,
            sessionKey: session.sessionKey,
            sessionStartedAt: created.startedAt,
            sampledAt: sessionSampledAt,
            inputOctets: session.bytesIn,
            outputOctets: session.bytesOut,
            sessionSeconds: session.seconds,
            isBaseline: false,
            isFreshnessSample: true,
          },
        );
      }
      inserted++;
    }

    if (counterSamples.length > 0) {
      await tx.usageCounterSample.createMany({
        data: counterSamples,
        skipDuplicates: true,
      });
    }

    // A successful poll is a complete snapshot of this router's active
    // sessions. Close previously-open sessions that are no longer present.
    // This is deliberately scoped to the router: RouterOS internal IDs such
    // as "*1" are only unique on one device, not across an ISP's fleet.
    if (options.nasDeviceId) {
      const openSessions = await tx.networkSessionLog.findMany({
        where: {
          tenantId,
          nasDeviceId: options.nasDeviceId,
          endedAt: null,
          sessionKey: { not: null },
        },
        select: { id: true, sessionKey: true, accessType: true, startedAt: true },
      });
      const endedAt = sampledAt;
      for (const open of openSessions) {
        const key = open.sessionKey ? `${open.accessType}:${open.sessionKey}` : null;
        if (key && !seenSessionKeys.has(key)) {
          await tx.networkSessionLog.update({
            where: { id: open.id },
            data: { endedAt },
          });
          if (open.sessionKey) {
            const sourceKey = [
              options.nasDeviceId,
              open.accessType,
              open.sessionKey,
              open.startedAt.toISOString(),
            ].join(":");
            const lastSample = await tx.usageCounterSample.findFirst({
              where: {
                tenantId,
                source: "routeros",
                sourceKey,
                sessionEndedAt: null,
              },
              orderBy: { sampledAt: "desc" },
              select: { id: true },
            });
            if (lastSample) {
              await tx.usageCounterSample.update({
                where: { id: lastSample.id },
                data: { sessionEndedAt: endedAt, isIncomplete: true },
              });
            }
          }
        }
      }
    }
  });

  return { inserted, updated };
}

/**
 * Read live sessions off a MikroTik and record them.
 *
 * PPPoE and hotspot are read from two different endpoints and recorded with
 * their own access type, so a later report can separate them.
 */
/**
 * Record a complete pair of RouterOS active-session snapshots. The two
 * access types may have been sampled by separate connector operations, so
 * each observation keeps its own timestamp while stale-session closure uses
 * the later snapshot time.
 */
export async function recordRouterSessionSnapshots(params: {
  tenantId: string;
  nasDeviceId: string;
  pppoeRows: RouterOsReply[];
  hotspotRows: RouterOsReply[];
  pppoeSampledAt: Date;
  hotspotSampledAt: Date;
}): Promise<{ inserted: number; updated: number; pppoe: number; hotspot: number }> {
  const pppoe = normaliseRouterOsSessions(params.pppoeRows, "pppoe", {
    now: params.pppoeSampledAt,
  }).map((session) => ({ ...session, sampledAt: params.pppoeSampledAt }));
  const hotspot = normaliseRouterOsSessions(params.hotspotRows, "hotspot", {
    now: params.hotspotSampledAt,
  }).map((session) => ({ ...session, sampledAt: params.hotspotSampledAt }));

  const [subscriptions, tenant] = await Promise.all([
    withTenant(params.tenantId, (tx) =>
      tx.subscription.findMany({
        select: { id: true, radiusUsername: true },
      }),
    ),
    withTenant(params.tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: params.tenantId },
        select: { radiusDatabaseUrl: true },
      }),
    ),
  ]);
  const subscriberIds = sessionSubscriberIdMap(
    params.tenantId,
    subscriptions,
    isSharedRadiusDatabase(tenant?.radiusDatabaseUrl ?? null),
  );
  const sampledAt = params.pppoeSampledAt > params.hotspotSampledAt
    ? params.pppoeSampledAt
    : params.hotspotSampledAt;
  const result = await recordSessions(
    params.tenantId,
    [...pppoe, ...hotspot],
    { nasDeviceId: params.nasDeviceId, subscriberIds, sampledAt },
  );

  return {
    ...result,
    pppoe: params.pppoeRows.length,
    hotspot: params.hotspotRows.length,
  };
}

/**
 * Read live sessions off a MikroTik and record them.
 *
 * PPPoE and hotspot are read from two different endpoints and recorded with
 * their own access type, so a later report can separate them.
 */
export async function collectRouterSessions(params: {
  tenantId: string;
  client: RouterOsClient;
  nasDeviceId: string;
}): Promise<{ inserted: number; updated: number; pppoe: number; hotspot: number }> {
  // Both lists must be read successfully before stale sessions are closed.
  // If either RouterOS command fails, recordSessions is not called and the
  // previous snapshot remains intact.
  const [pppRows, hotspotRows] = await Promise.all([
    params.client.activePppSessions(),
    params.client.activeHotspotUsers(),
  ]);
  const sampledAt = new Date();

  return recordRouterSessionSnapshots({
    tenantId: params.tenantId,
    nasDeviceId: params.nasDeviceId,
    pppoeRows: pppRows,
    hotspotRows: hotspotRows,
    pppoeSampledAt: sampledAt,
    hotspotSampledAt: sampledAt,
  });
}

/**
 * Standalone collector for callers that do not already hold a RouterOS
 * connection. The recurring router sync uses collectRouterSessions() so it
 * can reuse the connection it has already authenticated.
 */
export async function collectFromMikrotik(params: {
  tenantId: string;
  host: string;
  port?: number;
  username: string;
  password: string;
  nasDeviceId?: string;
}): Promise<{ inserted: number; updated: number; pppoe: number; hotspot: number }> {
  if (params.nasDeviceId) {
    const connectorBlock = await directRouterAccessFailure(params.tenantId, params.nasDeviceId);
    if (connectorBlock) throw new Error(connectorBlock.error);
  }

  const client = new RouterOsClient({
    host: params.host,
    port: params.port,
    username: params.username,
    password: params.password,
  });

  try {
    await client.login();
    if (!params.nasDeviceId) {
      throw new Error("A NAS device id is required to safely record router sessions.");
    }
    return await collectRouterSessions({
      tenantId: params.tenantId,
      client,
      nasDeviceId: params.nasDeviceId,
    });
  } finally {
    client.close();
  }
}

export interface UsageSummary {
  accessType: AccessType;
  sessions: number;
  bytesIn: bigint;
  bytesOut: bigint;
  seconds: bigint;
}

/**
 * Usage over a window, split by access type.
 *
 * `granularity` is "day" or "month"; it decides the bucket, not the range.
 * The range is always supplied by the caller, so "this month" and "last
 * month" are the same code path with different bounds.
 */
export async function usageSummary(
  tenantId: string,
  options: {
    from: Date;
    to: Date;
    granularity?: "day" | "month";
    accessType?: AccessType;
  },
): Promise<UsageSummary[]> {
  const granularity = options.granularity ?? "day";

  return withTenant(tenantId, async (tx) => {
    const rows = await tx.$queryRaw<
      {
        bucket: Date;
        access_type: string;
        sessions: bigint;
        bytes_in: bigint;
        bytes_out: bigint;
        seconds: bigint;
      }[]
    >`
      SELECT
        date_trunc('${Prisma.raw(granularity)}', started_at) AS bucket,
        access_type,
        COUNT(*)::bigint AS sessions,
        COALESCE(SUM(bytes_in), 0)::bigint AS bytes_in,
        COALESCE(SUM(bytes_out), 0)::bigint AS bytes_out,
        COALESCE(SUM(seconds), 0)::bigint AS seconds
      FROM network_session_logs
      WHERE started_at >= ${options.from}
        AND started_at < ${options.to}
        ${options.accessType ? Prisma.sql`AND access_type = ${options.accessType}` : Prisma.empty}
      GROUP BY bucket, access_type
      ORDER BY bucket ASC
    `;

    return rows.map((row) => ({
      accessType: row.access_type as AccessType,
      sessions: Number(row.sessions),
      bytesIn: row.bytes_in,
      bytesOut: row.bytes_out,
      seconds: row.seconds,
    }));
  });
}
