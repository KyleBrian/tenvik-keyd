/**
 * The discovery jobs.
 *
 * These are the handlers that keep the platform's picture of the network
 * current without anybody having to ask.
 *
 * WHY DISCOVERY NEEDS A SCHEDULE
 *
 * A discovery run is a snapshot, and networks change. A router that was
 * online goes offline. A router that was adopted is re-addressed. A
 * device that was found goes away.
 *
 * The question an operator needs answered is "has anything changed since
 * I last looked", and that question can only be answered if the platform
 * was looking while nobody was watching.
 *
 * TWO JOBS, TWO RHYTHMS
 *
 *   sync_network_devices    every fifteen minutes. Reading a router is
 *                           cheap and the answer is wanted quickly — a
 *                           router that has gone down should be on the
 *                           attention centre before a customer rings.
 *
 *   prune_discovered_devices hourly. Deleting a device is not something
 *                           to do eagerly, and the retention window is a
 *                           month.
 */

import { registerJobHandler } from "@/lib/worker/registry";
import type { JobContext, JobResult } from "@/lib/worker/types";
import { withTenant } from "@/lib/db";
import { syncTenantRouters, pruneStaleDevices, markStaleDevices } from "@/lib/network/discovery/sync";

export const SYNC_NETWORK_DEVICES_JOB = "sync_network_devices";
export const PRUNE_DISCOVERED_DEVICES_JOB = "prune_discovered_devices";

/**
 * Refresh every managed router and record what changed.
 *
 * A router that does not answer is recorded as offline and the job moves
 * on. The job does not fail because one router is down — that is the
 * condition the job exists to detect.
 */
export async function handleSyncNetworkDevices(
  ctx: JobContext,
): Promise<JobResult> {
  const report = await syncTenantRouters(ctx.tenantId);
  const marked = await markStaleDevices(ctx.tenantId);

  return {
    ok: true,
    detail:
      `Synced ${report.probed} router(s) for tenant ${ctx.tenantId}: ` +
      `${report.online} online, ${report.offline} offline, ` +
      `${report.authFailed} refusing the login, ${report.unknown} unknown` +
      (report.details.length > 0 ? ` — ${report.details.join("; ")}` : "") +
      (marked > 0 ? `. ${marked} device(s) marked unreachable` : ""),
  };
}

/**
 * Forget the devices that have been gone for a month.
 *
 * A device that has been adopted is never pruned. It is a managed router,
 * and whether it is answering right now is a different question.
 */
export async function handlePruneDiscoveredDevices(
  ctx: JobContext,
): Promise<JobResult> {
  const removed = await pruneStaleDevices(ctx.tenantId);

  return {
    ok: true,
    detail: `Pruned ${removed} discovered device(s) not seen for 30 days`,
  };
}

/**
 * The devices the platform found, as a count.
 *
 * Used by the operator's dashboard: "you have four devices waiting to be
 * adopted" is a useful thing to say out loud.
 */
export async function countPendingDevices(
  tenantId: string,
): Promise<number> {
  return withTenant(tenantId, (tx) =>
    tx.discoveredDevice.count({
      where: { tenantId, status: "discovered" },
    }),
  );
}

registerJobHandler(SYNC_NETWORK_DEVICES_JOB, handleSyncNetworkDevices);
registerJobHandler(PRUNE_DISCOVERED_DEVICES_JOB, handlePruneDiscoveredDevices);
