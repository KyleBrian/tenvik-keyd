/**
 * Keeping the platform's picture of the network current.
 *
 * WHY DISCOVERY IS NOT ENOUGH
 *
 * A discovery is a snapshot. The network does not stay as it was found.
 *
 *   A router that was online is now offline, and the operator needs to
 *   know before a customer rings.
 *
 *   A router that was adopted has been re-addressed, or renamed, or
 *   replaced with a different model, and the platform's record of it is
 *   now wrong.
 *
 *   A device that was found has gone away, and the discovery list is
 *   filling up with ghosts.
 *
 * So there are two background jobs:
 *
 *   sync_network_devices   read every managed router, refresh what the
 *                          platform knows about it, and record its
 *                          health
 *   prune_discovered_devices  forget the devices that have been gone for
 *                          long enough that they are certainly not coming
 *                          back
 *
 * THE RULE ABOUT A ROUTER THAT DOES NOT ANSWER
 *
 * The same rule as the existing probe: a router that does not answer is
 * DATA, not an exception. It is written down as offline and the job
 * moves on to the next router.
 *
 * If the job threw on the first dead router, one dead router would stop
 * every OTHER router from being monitored, and the platform would go
 * blind exactly when it most needs to see.
 *
 * THE RULE ABOUT AUTHENTICATION FAILURES
 *
 * A router that answers but refuses the login is a different thing from
 * a router that does not answer, and the operator needs to be told which
 * one it is. "The password is wrong" and "the router is down" have
 * completely different fixes, and the one-line summary on the console
 * must not blur them.
 *
 * So an authentication failure is recorded as its own state, with the
 * reason attached, and it is NOT counted as the router being offline.
 */

import { withTenant } from "@/lib/db";
import { readCredential } from "@/lib/credentials";
import { RouterOsClient } from "../routeros";
import { readRouterFacts } from "./adopt";
import { normaliseMac } from "./identity";
import { collectRouterSessions } from "../session-log";

/** How long a device may be unseen before the platform stops caring. */
export const DEVICE_RETENTION_DAYS = 30;

/** The state a router is in after a sync. */
export type SyncOutcome = "online" | "offline" | "auth_failed" | "unknown";

export interface SyncReport {
  probed: number;
  online: number;
  offline: number;
  authFailed: number;
  unknown: number;
  details: string[];
}

async function recordUsagePollFailure(
  tenantId: string,
  deviceId: string,
  error: string,
): Promise<void> {
  await withTenant(tenantId, (tx) =>
    tx.nasDevice.update({
      where: { id: deviceId },
      data: { usagePollError: error },
    }),
  );
}

/**
 * Refresh the platform's record of one router.
 *
 * The facts come from the router itself: the model, the version, the
 * serial number, the identity and its own MAC address. Those are written
 * back onto the router record, so the console shows what the hardware
 * says rather than what somebody typed months ago.
 *
 * The credential is decrypted before it is used. A router whose stored
 * password cannot be decrypted is a DEPLOYMENT fault — usually a rotated
 * encryption key — and it is reported as such, because telling the
 * operator their router is down when the fault is in the platform is
 * exactly the kind of mistake that costs a day.
 */
function supportsActiveSessionReads(version: string | null): boolean {
  const match = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 1);
}

async function syncRouter(
  tenantId: string,
  device: {
    id: string;
    name: string;
    nasName: string;
    ipAddress: string | null;
    routerUsername: string | null;
    routerPassword: string | null;
    siteId: string | null;
    usagePolledAt: Date | null;
    usagePollError: string | null;
  },
): Promise<{ outcome: SyncOutcome; error: string | null; facts: FactSummary | null }> {
  // A connector-bound router must never fall back to a cloud-side RouterOS
  // socket. Its private LAN address and credentials are reachable only from
  // the enrolled site connector.
  const binding = await withTenant(tenantId, (tx) =>
    tx.routerConnectorBinding.findFirst({
      where: { tenantId, nasDeviceId: device.id },
      select: {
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
  if (binding) {
    const now = new Date();
    const connector = binding.connector;
    const connectorFresh =
      connector.status === "online" &&
      supportsActiveSessionReads(connector.version) &&
      connector.revokedAt === null &&
      connector.tokenExpiresAt > now &&
      connector.lastSeenAt !== null &&
      now.getTime() - connector.lastSeenAt.getTime() <= 120_000;
    const usageFresh =
      device.usagePolledAt !== null &&
      now.getTime() - device.usagePolledAt.getTime() <= 45 * 60 * 1000 &&
      device.usagePollError === null;
    const healthy = connectorFresh && usageFresh;
    const error = healthy
      ? null
      : !connectorFresh
        ? "Management connector is offline or stale; router reachability is unknown."
        : device.usagePollError ?? "Waiting for a successful remote session snapshot.";
    await withTenant(tenantId, (tx) =>
      tx.nasDevice.updateMany({
        where: { tenantId, id: device.id },
        data: {
          healthStatus: healthy ? "online" : "unknown",
          healthCheckedAt: now,
          healthError: error,
          ...(healthy ? { lastSeenAt: device.usagePolledAt } : {}),
        },
      }),
    );
    return {
      outcome: healthy ? "online" : "unknown",
      error,
      facts: null,
    };
  }

  const username =
    device.routerUsername ??
    (device.routerPassword ? null : (process.env.ROUTEROS_USER ?? null));

  const storedPassword =
    device.routerPassword ??
    (device.routerUsername ? null : (process.env.ROUTEROS_PASSWORD ?? null));

  if (!username || !storedPassword) {
    await recordUsagePollFailure(
      tenantId, device.id, "No RouterOS credentials are configured.",
    );
    return {
      outcome: "unknown",
      error: "no RouterOS credentials are configured for this router",
      facts: null,
    };
  }

  let password: string | null;
  try {
    password = readCredential(tenantId, "router_password", storedPassword);
  } catch (err) {
    const error = `the stored RouterOS password could not be decrypted: ${
        err instanceof Error ? err.message : String(err)
      }`;
    await recordUsagePollFailure(tenantId, device.id, error);
    return { outcome: "unknown", error, facts: null };
  }

  if (!password) {
    await recordUsagePollFailure(
      tenantId, device.id, "No RouterOS credentials are configured.",
    );
    return {
      outcome: "unknown",
      error: "no RouterOS credentials are configured for this router",
      facts: null,
    };
  }

  const client = new RouterOsClient({
    host: device.ipAddress ?? device.nasName,
    username,
    password,
    timeoutMs: 8000,
  });

  try {
    await client.login();
    const facts = await readRouterFacts(client, device.ipAddress);

    // Session polling is independent of router identity/health. A failure
    // to read the active-session menus must not mark a reachable router
    // offline, but a successful poll records per-subscriber counters for
    // usage reporting when this operator does not use FreeRADIUS.
    let usagePollError: string | null = null;
    try {
      await collectRouterSessions({
        tenantId,
        client,
        nasDeviceId: device.id,
      });
    } catch (sessionError) {
      usagePollError = sessionError instanceof Error
        ? sessionError.message
        : String(sessionError);
      console.warn(
        `[network-sync] could not collect sessions from ${device.name}: ${usagePollError}`,
      );
    }

    await withTenant(tenantId, (tx) =>
      tx.nasDevice.update({
        where: { id: device.id },
        data: {
          model: facts.model,
          osVersion: facts.osVersion,
          serialNumber: facts.serialNumber,
          routerIdentity: facts.identity,
          ...(facts.macAddress
            ? { macAddress: facts.macAddress }
            : {}),
          lastSyncedAt: new Date(),
          healthStatus: "online",
          healthCheckedAt: new Date(),
          healthError: null,
          lastSeenAt: new Date(),
          ...(usagePollError
            ? { usagePollError }
            : { usagePolledAt: new Date(), usagePollError: null }),
        },
      }),
    );

    return {
      outcome: "online",
      error: null,
      facts: {
        model: facts.model,
        osVersion: facts.osVersion,
        serialNumber: facts.serialNumber,
        macAddress: facts.macAddress,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    // An authentication failure is its own outcome. The router is
    // answering — it is the password that is wrong — and the operator has
    // to be told that, because "the router is down" would send them to
    // the wrong place entirely.
    const authFailed = /invalid credentials|not logged in/i.test(message);
    await recordUsagePollFailure(tenantId, device.id, message);

    await withTenant(tenantId, (tx) =>
      tx.nasDevice.update({
        where: { id: device.id },
        data: {
          healthStatus: authFailed ? "degraded" : "offline",
          healthCheckedAt: new Date(),
          healthError: authFailed
            ? `the router answered but refused the login: ${message}`
            : message,
        },
      }),
    );

    return {
      outcome: authFailed ? "auth_failed" : "offline",
      error: message,
      facts: null,
    };
  } finally {
    client.close();
  }
}

interface FactSummary {
  model: string | null;
  osVersion: string | null;
  serialNumber: string | null;
  macAddress: string | null;
}

/**
 * Refresh every managed router for a tenant.
 */
export async function syncTenantRouters(tenantId: string): Promise<SyncReport> {
  const devices = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        nasName: true,
        ipAddress: true,
        routerUsername: true,
        routerPassword: true,
        siteId: true,
        usagePolledAt: true,
        usagePollError: true,
      },
    }),
  );

  const report: SyncReport = {
    probed: devices.length,
    online: 0,
    offline: 0,
    authFailed: 0,
    unknown: 0,
    details: [],
  };

  for (const device of devices) {
    // One router at a time. A router that hangs must not stop the others
    // from being synced, and a small fleet does not need the parallelism.
    const result = await syncRouter(tenantId, device);

    if (result.outcome === "online") {
      report.online += 1;
      continue;
    }
    if (result.outcome === "offline") {
      report.offline += 1;
      report.details.push(`${device.name}: ${result.error ?? "unreachable"}`);
      continue;
    }
    if (result.outcome === "auth_failed") {
      report.authFailed += 1;
      report.details.push(
        `${device.name}: the router refused the login — the stored password is probably wrong`,
      );
      continue;
    }

    report.unknown += 1;
    report.details.push(`${device.name}: ${result.error ?? "unknown"}`);
  }

  return report;
}

/**
 * Forget the devices that have been gone for long enough.
 *
 * A device that was not seen in the latest discovery is marked
 * "unreachable" rather than deleted, because deleting it would throw
 * away the record of what was there. But a device that has been gone for
 * a month is not coming back, and a discovery list that grows forever is
 * a discovery list nobody reads.
 *
 * A device that has been ADOPTED is never pruned. It is a managed
 * router, and whether it is currently answering is a different question.
 */
export async function pruneStaleDevices(
  tenantId: string,
  retentionDays = DEVICE_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

  const removed = await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.deleteMany({
      where: {
        tenantId,
        status: { in: ["unreachable", "ignored"] },
        adoptedNasDeviceId: null,
        lastSeenAt: { lt: cutoff },
      },
    }),
  );

  return removed.count;
}

/**
 * Mark the devices that were seen a long time ago as unreachable.
 *
 * The discovery itself does this for the devices it did not see. This
 * does it for the devices that have not been seen since the last run,
 * which is what happens when a discovery is not run for a while.
 */
export async function markStaleDevices(tenantId: string): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const marked = await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.updateMany({
      where: {
        tenantId,
        status: { in: ["discovered", "unsupported"] },
        adoptedNasDeviceId: null,
        lastSeenAt: { lt: cutoff },
      },
      data: {
        status: "unreachable",
        statusReason:
          "the device has not been seen in over a day — it may be off, or it may be on a network the platform does not reach",
      },
    }),
  );

  return marked.count;
}

/**
 * The MAC address of a router, normalised.
 *
 * Exported because the adoption path and the sync path must agree on
 * what a MAC address looks like, or the same router would be filed
 * under two keys.
 */
export function routerMac(value: string | null | undefined): string | null {
  return normaliseMac(value);
}
