/**
 * The job queue, as the operator sees it.
 *
 * WHY THIS PAGE EXISTS
 *
 * The queue is a transactional outbox: a job row is written in the same
 * transaction as the change that caused it, so there is no dual write and
 * no Redis. The consequence is that the queue is IN the database, in the
 * operator's own database, and that is the only place anybody can look at
 * it. Which means the operator needs a screen for it — otherwise the
 * question "is the platform doing its work" can only be answered by
 * somebody with a psql prompt.
 *
 * WHY IT SHOWS THE REAL QUEUE AND NOT A SCHEDULE
 *
 * A page of "scheduled billing, provisioning retries, notifications" with
 * tick marks beside them would be a picture of what the platform intends to
 * do. The honest thing is the queue itself: what is pending, what is
 * running, what has failed, and how many times each job has been retried.
 * Those are rows, and they are readable.
 *
 * WHERE THE SCHEDULE ACTUALLY LIVES
 *
 * In lib/worker/recurring.ts, which is a list of job kinds and how often
 * each one is due. The scheduler is not a calendar and there is no cron
 * table: the worker tick enqueues the recurring work on every pass, and
 * the tick itself is driven by scripts/worker.sh — or by anything else that
 * POSTs to /api/jobs/run with the cron secret. So this page names both:
 * the plan, and the thing that executes it.
 */

import { withTenant } from "./db";
import type { StaffSession } from "./auth";
import { RECURRING_JOBS } from "./worker/recurring";
import { listJobHandlers } from "@/lib/worker/registry";

/*
 * Importing a handler module registers its handlers.
 *
 * The registry only knows about a handler that has been loaded, and the
 * dispatcher loads them by importing the modules. The same contract applies
 * here: without these imports the list of registered handlers is empty, and
 * an operator reading an empty list would conclude that nothing handles the
 * jobs in the queue.
 */
import "@/lib/worker/handlers/billing";
import "@/lib/worker/handlers/usage";
import "@/lib/worker/handlers/notifications";
import "@/lib/worker/handlers/network";
import "@/lib/worker/handlers/discovery";
import "@/lib/worker/handlers/webhooks";

export interface QueueJobRow {
  id: string;
  kind: string;
  status: string;
  /** How many times the job has been claimed. */
  attempts: number;
  runAt: Date;
  lockedUntil: Date | null;
  lastError: string | null;
  idempotencyKey: string;
  createdAt: Date;
  /** The payload, as a short string for the row. */
  payload: string;
}

export interface QueueCounts {
  pending: number;
  running: number;
  done: number;
  failed: number;
  /** How many claims there have been in total. */
  attempts: number;
  /** How many of those claims were repeats of a job already tried. */
  retries: number;
  /** The jobs that have never run. */
  fresh: number;
}

/**
 * The queue for this operator.
 *
 * The tenant predicate is explicit and not redundant. `job_queue` is one of
 * the tables whose row-level security is NOT forced — the runner claims
 * work for every operator in one statement — so the database does not
 * filter this table for us. Without the predicate this page would show
 * every operator's jobs, which is exactly the kind of leak the tenancy
 * design exists to prevent.
 */
export async function listQueueJobs(
  session: StaffSession,
  filter?: { status?: string; kind?: string },
  limit = 100,
): Promise<QueueJobRow[]> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.jobQueue.findMany({
      where: {
        tenantId,
        ...(filter?.status && filter.status !== "all"
          ? { status: filter.status }
          : {}),
        ...(filter?.kind && filter.kind !== "all"
          ? { kind: filter.kind }
          : {}),
      },
      orderBy: [{ status: "asc" }, { runAt: "desc" }],
      take: limit,
      select: {
        id: true,
        kind: true,
        status: true,
        attempts: true,
        runAt: true,
        lockedUntil: true,
        lastError: true,
        idempotencyKey: true,
        createdAt: true,
        payload: true,
      },
    }),
  );

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    attempts: row.attempts,
    runAt: row.runAt,
    lockedUntil: row.lockedUntil,
    lastError: row.lastError,
    idempotencyKey: row.idempotencyKey,
    createdAt: row.createdAt,
    payload: summarise(row.payload),
  }));
}

/**
 * The counts, in one read.
 */
export async function queueCounts(session: StaffSession): Promise<QueueCounts> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.jobQueue.findMany({
      where: { tenantId },
      select: { status: true, attempts: true },
    }),
  );

  const counts: QueueCounts = {
    pending: 0,
    running: 0,
    done: 0,
    failed: 0,
    attempts: 0,
    retries: 0,
    fresh: 0,
  };

  for (const row of rows) {
    if (row.status === "pending") counts.pending += 1;
    else if (row.status === "running") counts.running += 1;
    else if (row.status === "done") counts.done += 1;
    else if (row.status === "failed") counts.failed += 1;

    counts.attempts += row.attempts;
    // A job that has been claimed more than once has been retried: the
    // runner increments the counter every time it picks a job up, so the
    // second claim is the first retry.
    if (row.attempts > 1) counts.retries += row.attempts - 1;
    if (row.attempts === 0) counts.fresh += 1;
  }

  return counts;
}

/**
 * The kinds of job the platform knows how to run, and how often each is due.
 *
 * This is the schedule, read from the file that owns it — not a list
 * written here that could drift from the code.
 */
export function recurringPlan(): Array<{
  kind: string;
  everySeconds: number;
  handled: boolean;
}> {
  const handlers = new Set(listJobHandlers());

  return RECURRING_JOBS.map((job) => ({
    kind: job.kind,
    everySeconds: job.everySeconds,
    handled: handlers.has(job.kind),
  }));
}

/**
 * Every kind the platform has a handler for, whether it is recurring or not.
 */
export function handlerKinds(): string[] {
  return listJobHandlers();
}

/**
 * The kinds of job in the queue, for the filter.
 *
 * Taken from the rows rather than from a list in the code, because a kind
 * that is in the queue but not in the code is exactly the kind an operator
 * needs to see.
 */
export async function queueKinds(session: StaffSession): Promise<string[]> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.jobQueue.groupBy({
      by: ["kind"],
      where: { tenantId },
      _count: { _all: true },
    }),
  );

  return rows
    .map((row) => row.kind)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * A payload as one short line.
 *
 * The payloads carry ids — which delivery, which customer, which invoice —
 * and an operator reading a failed job wants to know which one. The line is
 * truncated because the payload of a webhook delivery carries the whole
 * event body, and the body is not what went wrong.
 */
function summarise(payload: unknown): string {
  if (payload === null || payload === undefined) return "{}";

  if (typeof payload !== "object") return String(payload);

  const record = payload as Record<string, unknown>;
  const parts = Object.entries(record)
    .filter(([, value]) => typeof value !== "object" || value === null)
    .map(([key, value]) => `${key}=${String(value)}`);

  if (parts.length === 0) return "{…}";

  const line = parts.join(" ");
  return line.length > 140 ? `${line.slice(0, 137)}…` : line;
}
