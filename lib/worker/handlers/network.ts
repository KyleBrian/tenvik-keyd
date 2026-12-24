/**
 * Network job handlers.
 *
 * These are the handlers that watch the routers and keep the platform's
 * picture of the network current.
 *
 * WHY ROUTER MONITORING IS A JOB AND NOT A PAGE LOAD
 *
 * The network page shows the routers when an operator opens it. That is
 * fine for a manual check and useless for an alarm. The question an
 * operator actually needs answered is "has anything changed since I last
 * looked", and that question can only be answered if the platform was
 * looking while nobody was watching.
 *
 * So the probe runs on a schedule, writes what it finds, and the attention
 * centre reads the result. "Router Edge PPPoE 01 has not answered for 12
 * minutes" is exactly the kind of thing the attention centre exists for.
 *
 * THE RULE ABOUT A DOWN ROUTER
 *
 * A router that does not answer is the normal condition this job exists to
 * detect. It is DATA, not an exception.
 *
 * So the probe does not fail when a router is unreachable — it records an
 * unhealthy row and moves on to the next router. If the job threw on the
 * first dead router, then one dead router would stop every OTHER router
 * from being monitored, and the platform would go blind exactly when it
 * most needs to see. A router that is down is written down; a job that
 * cannot write anything down is a failure.
 *
 * THE RESILIENCE WRAPPER
 *
 * Each router is probed through `resilient()`, which gives a circuit
 * breaker, retries with exponential backoff, and a deadline.
 *
 * The breaker is the important one. A dead router that gets five retried
 * attempts every minute is a router consuming a worker slot and a socket
 * for a quarter of the time. The breaker trips after the failures pile up,
 * and the next probe fails fast — and by the time the cool-off expires,
 * the router is either back or genuinely gone.
 */

import { registerJobHandler } from "@/lib/worker/registry";
import type { JobContext, JobResult } from "@/lib/worker/types";
import { withTenant } from "@/lib/db";
import { resilient } from "@/lib/resilience";
import { RouterOsClient } from "@/lib/network/routeros";
import { readCredential } from "@/lib/credentials";
import { readRouterResourcesThroughConnector } from "@/lib/network/connector/wiring";

// ---------------------------------------------------------------------------
// Reading a router's resources
// ---------------------------------------------------------------------------

/**
 * The numbers worth keeping from a router's resource report.
 *
 * RouterOS reports percentages for cpu-load and memory, and free-disk in
 * kilobytes. Only the fields the platform understands are lifted out, so a
 * RouterOS version that adds a field does not silently change the meaning
 * of a stored row.
 */
interface RouterReading {
  cpu: number | null;
  memory: number | null;
  freeDiskKb: number | null;
  uptimeSeconds: number | null;
  version: string | null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Turn a RouterOS resource report into the stored shape.
 *
 * `uptime` arrives as a string like "1w2d3h4m5s", which is RouterOS's own
 * duration format rather than a number. It is parsed here, because the
 * stored column is a number of seconds and a consumer should not have to
 * know RouterOS's duration syntax to read it.
 */
export function parseResourceReport(
  report: Record<string, unknown>,
): RouterReading {
  return {
    cpu: readNumber(report["cpu-load"]),
    memory: readNumber(report["free-memory"]),
    freeDiskKb: readNumber(report["free-hdd-space"]),
    uptimeSeconds: parseRouterOsDuration(report["uptime"]),
    version:
      typeof report["version"] === "string" ? report["version"] : null,
  };
}

/**
 * Parse a RouterOS duration into seconds.
 *
 * RouterOS writes uptime as a run of `<number><unit>` pairs: "1w2d3h4m5s".
 * The units are weeks, days, hours, minutes and seconds. An unparseable
 * value returns null rather than zero, because "we do not know the uptime"
 * and "the router has been up for no time at all" are different facts and
 * only one of them is true.
 */
export function parseRouterOsDuration(value: unknown): number | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;

  const units: Record<string, number> = {
    w: 604800,
    d: 86400,
    h: 3600,
    m: 60,
    s: 1,
  };

  const matches = value.matchAll(/(\d+)([wdhms])/g);
  let total = 0;
  let matched = false;

  for (const match of matches) {
    const amount = Number(match[1]);
    const unit = units[match[2] ?? ""];
    if (unit === undefined) continue;
    total += amount * unit;
    matched = true;
  }

  return matched ? total : null;
}

// ---------------------------------------------------------------------------
// The probe
// ---------------------------------------------------------------------------

/**
 * Probe every active router for a tenant and record what it found.
 *
 * A router that cannot be reached produces an unhealthy row, not an
 * exception. That is the whole design of this function.
 */
async function probeTenantRouters(tenantId: string): Promise<{
  probed: number;
  healthy: number;
  unhealthy: number;
  details: string[];
}> {
  const devices = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        nasName: true,
        apiPort: true,
        routerUsername: true,
        routerPassword: true,
        siteId: true,
        lastRxBytes: true,
        lastTxBytes: true,
      },
    }),
  );

  const details: string[] = [];
  let healthy = 0;
  let unhealthy = 0;

  for (const device of devices) {
    const remote = await readRouterResourcesThroughConnector({
      tenantId,
      nasDeviceId: device.id,
    });
    if (remote.status !== "unmanaged") {
      if (remote.status === "succeeded") {
        const attributes = remote.attributes;
        const cpuValue = Number.parseInt(attributes["cpu-load"] ?? "", 10);
        const reading: RouterReading = {
          cpu: Number.isFinite(cpuValue) ? cpuValue : null,
          memory: null,
          freeDiskKb: null,
          uptimeSeconds: null,
          version: attributes.version ?? null,
        };
        await recordHealth(tenantId, device.id, true, reading, null, {
          rxBytes: device.lastRxBytes ?? 0n,
          txBytes: device.lastTxBytes ?? 0n,
        });
        await writeRouterState(tenantId, device.id, {
          status: "online",
          error: null,
        });
        await withTenant(tenantId, (tx) =>
          tx.nasDevice.updateMany({
            where: { id: device.id, tenantId },
            data: {
              ...(attributes.version ? { osVersion: attributes.version } : {}),
              ...(attributes["board-name"] ? { model: attributes["board-name"] } : {}),
            },
          }),
        );
        healthy += 1;
        details.push(`${device.name}: online through ${remote.connectorName}`);
      } else {
        const detail = remote.status === "pending"
          ? remote.detail
          : remote.detail;
        // A connector outage is not evidence that the router itself is down.
        await writeRouterState(tenantId, device.id, {
          status: "unknown",
          error: detail,
        });
        details.push(`${device.name}: connector status unknown (${detail})`);
      }
      continue;
    }
    // The credentials may be stored per router, or inherited from the
    // deployment environment for the routers configured before the
    // platform stored per-device credentials.
    //
    // The stored password is DECRYPTED before it is used. It is written
    // to the database as ciphertext, bound to the tenant and the column,
    // so handing the ciphertext to the RouterOS client would present
    // "enc:v1:..." as the password. Every probe would fail with an
    // authentication error, and the operator would be told their router
    // is down when the real fault is the probe.
    const username =
      device.routerUsername ??
      (device.routerPassword ? null : process.env.ROUTEROS_USER ?? null);

    const storedPassword =
      device.routerPassword ??
      (device.routerUsername ? null : process.env.ROUTEROS_PASSWORD ?? null);

    let password: string | null = null;
    if (storedPassword) {
      try {
        password = readCredential(
          tenantId,
          "router_password",
          storedPassword,
        );
      } catch (err) {
        // The credential cannot be read — usually the encryption key has
        // been rotated. That is a deployment fault, not a router fault,
        // so it is reported as such rather than as the router being down.
        await recordHealth(
          tenantId,
          device.id,
          false,
          null,
          `the stored RouterOS password could not be decrypted: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        await writeRouterState(tenantId, device.id, {
          status: "unknown",
          error: "the stored RouterOS password could not be decrypted",
        });
        unhealthy += 1;
        details.push(`${device.name}: stored password unreadable`);
        continue;
      }
    }

    if (!username || !password) {
      // No credentials means the router cannot be probed at all. That is
      // worth recording — an operator who thinks a router is monitored and
      // is not is worse off than one who knows it is not.
      await recordHealth(
        tenantId,
        device.id,
        false,
        null,
        "no RouterOS credentials are configured for this router",
      );
      await writeRouterState(tenantId, device.id, {
        status: "unknown",
        error: "no RouterOS credentials are configured for this router",
      });
      unhealthy += 1;
      details.push(`${device.name}: no credentials`);
      continue;
    }

    const client = new RouterOsClient({
      host: device.nasName,
      port: device.apiPort,
      username,
      password,
      timeoutMs: 8000,
    });

    try {
      const result = await resilient(
        `router:${device.id}`,
        async () => {
          await client.login();
          const resource = await client.systemResource();
          // The traffic counters are read in the same session. A router
          // that answers the resource report but not the interface list
          // is still healthy — the counters are a bonus, not a
          // requirement — so a failure here does not fail the probe.
          let traffic = { rxBytes: 0n, txBytes: 0n };
          try {
            traffic = await client.interfaceTraffic();
          } catch {
            traffic = { rxBytes: 0n, txBytes: 0n };
          }
          return { resource, traffic };
        },
        {
          timeoutMs: 8000,
          label: `RouterOS ${device.nasName}`,
          breaker: {
            failureThreshold: 3,
            resetTimeoutMs: 60_000,
          },
          retry: {
            attempts: 2,
            baseDelayMs: 500,
          },
        },
      );

      const reading = parseResourceReport(result.resource);

      await recordHealth(tenantId, device.id, true, reading, null, {
        rxBytes: result.traffic.rxBytes,
        txBytes: result.traffic.txBytes,
      });

      // The router's CURRENT state is written onto the router row, so
      // "which routers are off" is a column read rather than a scan of
      // the history.
      await writeRouterState(tenantId, device.id, {
        status: "online",
        error: null,
        rxBytes: result.traffic.rxBytes,
        txBytes: result.traffic.txBytes,
      });

      healthy += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);

      // A dead router is recorded, not thrown. See the note at the top of
      // this file.
      await recordHealth(tenantId, device.id, false, null, message);

      // A ROUTER THAT RESTARTS IS NOT A ROUTER THAT IS DOWN.
      //
      // A reboot, or a busy moment on a small board, refuses connections
      // for under a minute. Marking the router offline on the first failed
      // check made a restart read as an outage: every screen went red, and
      // the next check put it back. So a failure inside one probe cycle of
      // a good answer is written as `degraded` — the router answered a
      // moment ago and the next check will decide.
      const answeredAt = await lastHealthyCheck(tenantId, device.id);
      const restarting =
        answeredAt !== null &&
        Date.now() - answeredAt.getTime() < ROUTER_RESTART_GRACE_MS;

      // The router is STILL REGISTERED — an unreachable router is a known
      // router that is not answering, not a router that does not exist.
      await writeRouterState(tenantId, device.id, {
        status: restarting ? "degraded" : "offline",
        error: restarting
          ? `The last check could not reach it, but it answered ${Math.max(
              1,
              Math.round((Date.now() - answeredAt.getTime()) / 1000),
            )} seconds ago, so it may be restarting. ${message}`
          : message,
      });

      unhealthy += 1;
      details.push(`${device.name}: ${message}`);
    } finally {
      client.close();
    }
  }

  return { probed: devices.length, healthy, unhealthy, details };
}

/**
 * Write one health row.
 *
 * The write must not fail the probe, so an error here is logged and
 * swallowed. A health row that cannot be written is a problem, but it is
 * not a reason to stop monitoring every other router.
 */
async function recordHealth(
  tenantId: string,
  nasDeviceId: string,
  ok: boolean,
  reading: RouterReading | null,
  error: string | null,
  traffic?: { rxBytes: bigint; txBytes: bigint },
): Promise<void> {
  try {
    await withTenant(tenantId, (tx) =>
      tx.routerHealth.create({
        data: {
          tenantId,
          nasDeviceId,
          ok,
          cpu: reading?.cpu ?? null,
          memory: reading?.memory ?? null,
          freeDiskKb: reading?.freeDiskKb ?? null,
          uptimeSeconds: reading?.uptimeSeconds ?? null,
          version: reading?.version ?? null,
          rxBytes: traffic?.rxBytes ?? 0n,
          txBytes: traffic?.txBytes ?? 0n,
          error,
        },
      }),
    );
  } catch (err) {
    console.error(
      `[probe_routers] could not write a health row for ${nasDeviceId}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

/**
 * How long a good answer protects a router from being called offline.
 *
 * One probe cycle. A router that answered on the last check and does not
 * answer now is probably restarting, so it is called `degraded`, not
 * `offline`. A router that misses two checks in a row is offline.
 */
const ROUTER_RESTART_GRACE_MS = 5 * 60 * 1000;

/**
 * When this router last answered a probe.
 *
 * Null means it has never answered, which is a router that is offline on
 * the first check rather than one that has just restarted.
 */
async function lastHealthyCheck(
  tenantId: string,
  nasDeviceId: string,
): Promise<Date | null> {
  try {
    const row = await withTenant(tenantId, (tx) =>
      tx.routerHealth.findFirst({
        where: { tenantId, nasDeviceId, ok: true },
        orderBy: { checkedAt: "desc" },
        select: { checkedAt: true },
      }),
    );

    return row?.checkedAt ?? null;
  } catch {
    return null;
  }
}

/**
 * Write the router's CURRENT state onto the router row.
 *
 * The health history records what happened; this column is what is
 * happening. "Which routers are off" is answered by reading this, which
 * is why it does not get slower as the history grows.
 *
 * The traffic counters are written here too, so the last known counters
 * survive the pruning of the health history.
 */
async function writeRouterState(
  tenantId: string,
  nasDeviceId: string,
  state: {
    status: "online" | "offline" | "degraded" | "unknown";
    error: string | null;
    rxBytes?: bigint;
    txBytes?: bigint;
  },
): Promise<void> {
  try {
    await withTenant(tenantId, (tx) =>
      tx.nasDevice.updateMany({
        where: { id: nasDeviceId, tenantId },
        data: {
          healthStatus: state.status,
          healthCheckedAt: new Date(),
          healthError: state.error,
          ...(state.rxBytes !== undefined
            ? { lastRxBytes: state.rxBytes }
            : {}),
          ...(state.txBytes !== undefined
            ? { lastTxBytes: state.txBytes }
            : {}),
        },
      }),
    );
  } catch (err) {
    console.error(
      `[probe_routers] could not write the router state for ${nasDeviceId}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Probe the tenant's routers and record their health.
 *
 * The job is per-tenant — the tenant id is in the context, and only that
 * tenant's routers are touched. The scheduler enqueues one of these per
 * tenant, which is what keeps a large operator from monopolising a tick.
 */
export async function handleProbeRouters(ctx: JobContext): Promise<JobResult> {
  const result = await probeTenantRouters(ctx.tenantId);

  return {
    ok: true,
    detail:
      `Probed ${result.probed} router(s) for tenant ${ctx.tenantId}: ` +
      `${result.healthy} healthy, ${result.unhealthy} unhealthy` +
      (result.details.length > 0 ? ` — ${result.details.join("; ")}` : ""),
  };
}

/**
 * Prune the health history.
 *
 * A router's CPU load is not interesting after a week, and the table grows
 * by one row per router per probe. Without this, a deployment with twenty
 * routers and a five-minute probe accumulates 5,760 rows a day.
 *
 * The retention window is 30 days: long enough to see a pattern — "this
 * router has been rebooting every Tuesday" — and short enough that the
 * table stays small.
 */
export async function handlePruneRouterHealth(
  ctx: JobContext,
): Promise<JobResult> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const removed = await withTenant(ctx.tenantId, (tx) =>
    tx.routerHealth.deleteMany({
      where: { tenantId: ctx.tenantId, checkedAt: { lt: cutoff } },
    }),
  );

  return {
    ok: true,
    detail: `Pruned ${removed.count} router health row(s) older than 30 days`,
  };
}

registerJobHandler("probe_routers", handleProbeRouters);
registerJobHandler("prune_router_health", handlePruneRouterHealth);
