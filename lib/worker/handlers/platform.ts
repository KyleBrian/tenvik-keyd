/**
 * Tenvik platform metering jobs.
 *
 * These jobs measure Tenvik's own customer-facing commercial usage. They
 * must remain separate from ISP subscriber usage rollups and ISP billing.
 */

import { captureBillableSubscriberSnapshot } from "@/lib/platform/metering";
import { registerJobHandler } from "@/lib/worker/registry";
import type { JobContext, JobResult } from "@/lib/worker/types";

export const CAPTURE_PLATFORM_METER_JOB = "capture_platform_meter";

/** Capture one tenant's daily billable-subscriber observation. */
export async function capturePlatformMeter(ctx: JobContext): Promise<JobResult> {
  try {
    const snapshot = await captureBillableSubscriberSnapshot(ctx.tenantId);
    return {
      ok: true,
      detail:
        `capture_platform_meter: recorded ${snapshot.value} billable subscribers for ${snapshot.snapshotDate.toISOString().slice(0, 10)} (UTC).`,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      detail: `capture_platform_meter: could not record the subscriber snapshot: ${detail}`,
    };
  }
}

registerJobHandler(CAPTURE_PLATFORM_METER_JOB, capturePlatformMeter);
