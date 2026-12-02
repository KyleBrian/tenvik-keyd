/**
 * The recurring jobs.
 *
 * WHY THIS FILE EXISTS
 *
 * A handler that nothing enqueues never runs. The platform had handlers
 * for probing the routers, pruning their health history and enforcing
 * fair use, and all of them were correct, and not one of them had ever
 * executed — because the job queue is a table and the table was only
 * ever written to by things a person did.
 *
 * That is the single worst failure mode a job platform has: it looks
 * alive, every handler is registered, the tests pass, and nothing
 * happens. The symptom is an operator saying "the routers never went
 * offline in the log" — because there is no log, because there is no
 * probe.
 *
 * So the scheduler enqueues the recurring work, and the tick that runs
 * the jobs calls it first.
 *
 * WHY THE SCHEDULER IS IDEMPOTENT AND WHY THAT MATTERS
 *
 * Every recurring job carries an idempotency key built from the tenant
 * and the time bucket. Two ticks in the same minute enqueue the same
 * key, and the unique index on it means the second insert is a no-op.
 *
 * That is what makes it safe to run the scheduler on every tick rather
 * than from a separate cron entry. A scheduler that could double-enqueue
 * would need its own locking, and a separate locking mechanism is a
 * separate thing to get wrong at three in the morning.
 *
 * WHY THE JOBS RUN PER TENANT
 *
 * Because a job carries a tenant id, and the handler runs inside that
 * tenant's database context. The scheduler walks the active tenants and
 * enqueues one job per tenant, so no handler ever has to guess whose
 * data it is working on.
 */

import type { Prisma } from "@prisma/client";
import { getPrisma } from "../db";
import { INGEST_USAGE_JOB } from "./handlers/usage";
import { DISPATCH_NOTIFICATIONS_JOB } from "./handlers/notifications";
import { CAPTURE_PLATFORM_METER_JOB } from "./handlers/platform";
import {
  SYNC_NETWORK_DEVICES_JOB,
  PRUNE_DISCOVERED_DEVICES_JOB,
} from "./handlers/discovery";

/**
 * One recurring job.
 */
export interface RecurringJob {
  /** The handler kind, which must match a registered handler. */
  kind: string;
  /** How often it runs. */
  everySeconds: number;
  /**
   * The payload. It may be a function of the tenant, because some jobs
   * need to know what to do — the invoice run needs the period, and the
   * period depends on the date.
   */
  payload?: (tenantId: string, now: Date) => Record<string, unknown>;
}

/**
 * The recurring work.
 *
 * The intervals are deliberately different because the work is different.
 * Probing a router every five minutes is enough to notice it has gone
 * and to tell the operator, and it is not so often that a fleet of
 * routers will not notice. Pruning the health history is hourly
 * because the history is kept for a month and pruning it every hour is
 * cheap. The renewal run is hourly because a subscription that ends at
 * 00:01 should be renewed by 01:00, and an hour of delay on a renewal
 * is a customer who has paid and not been let on.
 */
export const RECURRING_JOBS: RecurringJob[] = [
  {
    kind: "probe_routers",
    everySeconds: 300,
  },
  {
    kind: "prune_router_health",
    everySeconds: 3600,
  },
  {
    // The network sync is the job that keeps the platform's record of the
    // routers current — the model, the version, the serial number, the
    // MAC address — and that tells a router that has started refusing
    // the login apart from one that has gone dark.
    //
    // It runs more often than the health probe because it does more: it
    // writes back what the router says about itself, not just whether it
    // answered. Fifteen minutes is quick enough for a router that has
    // gone down to reach the attention centre before a customer rings,
    // and slow enough that a large fleet does not spend its whole day
    // being read.
    kind: SYNC_NETWORK_DEVICES_JOB,
    everySeconds: 900,
  },
  {
    // Pruning the discovery list is hourly, because a device that has
    // been gone for a month is not coming back and a list that grows
    // forever is a list nobody reads.
    kind: PRUNE_DISCOVERED_DEVICES_JOB,
    everySeconds: 3600,
  },
  {
    // Prepaid hotspot access is withdrawn promptly after its purchased
    // validity window; it is never billed as a recurring subscription.
    kind: "expire_nonrenewing_access",
    everySeconds: 60,
  },
  {
    kind: "renew_subscriptions",
    everySeconds: 3600,
  },
  {
    kind: "check_trial_expiry",
    everySeconds: 3600,
  },
  {
    // Refresh RADIUS/RouterOS counters first. A successful ingest queues the
    // fair-use enforcement job against those freshly written rollups.
    kind: INGEST_USAGE_JOB,
    everySeconds: 900,
  },
  {
    kind: DISPATCH_NOTIFICATIONS_JOB,
    everySeconds: 300,
  },
  {
    // A daily observation of the distinct active/grace subscriber count.
    // This records history only; it does not calculate charges or enforce
    // plan allowances.
    kind: CAPTURE_PLATFORM_METER_JOB,
    everySeconds: 86400,
  },
];

/**
 * Enqueue the recurring jobs that are due.
 *
 * Called at the start of every worker tick. It is cheap: the tenant list
 * is one query, and each insert is a no-op when the job for that bucket
 * already exists.
 */
type RecurringPrisma = Pick<ReturnType<typeof getPrisma>, "tenant" | "jobQueue">;

export async function enqueueRecurringJobs(
  prisma: RecurringPrisma = getPrisma(),
  now = new Date(),
): Promise<{
  tenants: number;
  enqueued: number;
}> {
  // The active tenants. A tenant that has been suspended does not get
  // its routers probed or its subscriptions renewed — the platform is
  // not running its business while it is closed.
  const tenants = await prisma.tenant.findMany({
    where: { status: { not: "suspended" } },
    select: { id: true },
  });

  let enqueued = 0;

  for (const tenant of tenants) {
    for (const job of RECURRING_JOBS) {
      const bucket = Math.floor(now.getTime() / (job.everySeconds * 1000));
      const key = `recurring:${job.kind}:${tenant.id}:${bucket}`;

      const created = await prisma.jobQueue.createMany({
        data: [
          {
            tenantId: tenant.id,
            kind: job.kind,
            payload: (job.payload
              ? job.payload(tenant.id, now)
              : {}) as Prisma.InputJsonValue,
            idempotencyKey: key,
          },
        ],
        skipDuplicates: true,
      });

      enqueued += created.count;
    }
  }

  return { tenants: tenants.length, enqueued };
}

/**
 * The recurring jobs that have no handler.
 *
 * A job kind nobody handles is a bug — the worker marks the job failed
 * and says so, which is right, but it means the job burns its retries
 * every bucket. This is used by the deployment check to catch it before
 * the platform runs.
 */
export function recurringKinds(): string[] {
  return RECURRING_JOBS.map((job) => job.kind);
}
