/**
 * Act on one queued job: put a failed job back in the queue, or run a job
 * right now.
 *
 * WHY "RUN NOW" RUNS THE HANDLER AND NOT THE QUEUE
 *
 * The queue is drained by the worker tick, and the tick is driven by
 * something outside the application — scripts/worker.sh, or anything else
 * that POSTs to /api/jobs/run with the cron secret. "Run this one now"
 * therefore cannot mean "put it at the front of the queue and hope": the
 * operator would be told it had run, and it would not have run until the
 * next tick, which on a quiet deployment might be a minute away and on a
 * deployment with no worker at all might be never.
 *
 * So this route calls the handler itself, inside the job's own tenant
 * context, and reports what the handler said. It is the same handler, the
 * same tenant and the same payload as the runner would use — the only
 * difference is that a person asked for it.
 *
 * WHY A LOCKED JOB IS REFUSED
 *
 * A job that is "running" is being worked on by the worker right now.
 * Running it a second time would do the work twice, and the handlers that
 * move money are written to be idempotent but not to be run concurrently.
 * So a locked job is refused, and the refusal says why.
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { auditContext, writeAudit } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { getJobHandler } from "@/lib/worker/registry";
import type { JobContext } from "@/lib/worker/types";
import { isJobLeaseActive, JOB_LEASE_SECONDS } from "@/lib/worker/lease";

export const dynamic = "force-dynamic";

const ActionBody = z.object({
  action: z.enum(["requeue", "run"]),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const parsed = ActionBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: 'Send an action of "requeue" or "run".' }, { status: 400 });
  }

  const { action } = parsed.data;
  const tenantId = auth.session.tenantId;
  const actor = auditContext(auth.session, request);

  // The job is read through the tenant's own context and filtered by
  // tenant as well: `job_queue` is not RLS-forced, so the database does
  // not do this for us.
  const job = await withTenant(tenantId, (tx) =>
    tx.jobQueue.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        kind: true,
        status: true,
        attempts: true,
        payload: true,
        lockedUntil: true,
        lastError: true,
        idempotencyKey: true,
        tenantId: true,
      },
    }),
  );

  if (!job) return json({ error: "No such job." }, { status: 404 });

  if (action === "requeue") {
    if (job.status !== "failed") {
      return json(
        { error: "Only failed jobs can be requeued. Pending jobs are already queued; running jobs must finish or lose their lease." },
        { status: 409 },
      );
    }

    // Put it back with a clean slate. The update is conditional so a
    // concurrent state change cannot overwrite a new worker lease.
    const requeued = await withTenant(tenantId, async (tx) => {
      const changed = await tx.jobQueue.updateMany({
        where: { id: job.id, tenantId, status: "failed" },
        data: {
          status: "pending",
          attempts: 0,
          runAt: new Date(),
          lockedUntil: null,
          lockToken: null,
          lastError: null,
        },
      });
      if (changed.count !== 1) return null;

      const updated = await tx.jobQueue.findFirst({
        where: { id: job.id, tenantId },
        select: { id: true, kind: true, status: true, runAt: true },
      });
      if (!updated) return null;

      await writeAudit(tx, actor, "job.requeued", "job_queue", job.id, {
        before: { status: job.status, attempts: job.attempts, lastError: job.lastError },
        after: { status: "pending", attempts: 0, kind: job.kind },
      });

      return updated;
    });

    if (!requeued) {
      return json(
        { error: "The job changed state before it could be requeued. Refresh and try again." },
        { status: 409 },
      );
    }

    return json({
      ok: true,
      action,
      id: requeued.id,
      status: requeued.status,
      detail: `The ${job.kind} job is back in the queue and will be picked up on the next worker tick.`,
    });
  }

  // RUN NOW. Claim the row atomically before invoking the handler. A
  // pending job must not remain visible to the scheduled worker while the
  // operator is executing it directly.
  if (job.status === "done") {
    return json(
      { error: "That job has already run. Re-queue it if it needs to run again." },
      { status: 400 },
    );
  }

  const now = new Date();
  if (isJobLeaseActive(job.status, job.lockedUntil, now)) {
    return json(
      {
        error:
          "That job is being worked on right now — the worker has it locked. Try again once the lock expires.",
      },
      { status: 409 },
    );
  }

  const handler = getJobHandler(job.kind);
  if (!handler) {
    return json(
      {
        error: `Nothing in the platform handles a "${job.kind}" job. It will fail the same way when the worker picks it up.`,
      },
      { status: 400 },
    );
  }

  const lockToken = randomUUID();
  const lockedUntil = new Date(now.getTime() + JOB_LEASE_SECONDS * 1000);
  const claimed = await withTenant(tenantId, (tx) =>
    tx.jobQueue.updateMany({
      where: {
        id: job.id,
        tenantId,
        OR: [
          {
            status: "pending",
            OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
          },
          {
            status: "failed",
            OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
          },
          {
            status: "running",
            OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
          },
        ],
      },
      data: {
        status: "running",
        attempts: { increment: 1 },
        lockedUntil,
        lockToken,
      },
    }),
  );

  if (claimed.count !== 1) {
    return json(
      { error: "The job changed state before it could be claimed. Refresh and try again." },
      { status: 409 },
    );
  }

  const ctx: JobContext = {
    jobId: job.id,
    kind: job.kind,
    // The tenant comes from the row, never from the caller. The caller
    // happens to be the same operator, but the rule is what keeps a job
    // from being run against the wrong data.
    tenantId: job.tenantId ?? tenantId,
    payload: (job.payload ?? {}) as Record<string, unknown>,
    attempts: job.attempts + 1,
    lockToken,
  };

  let detail: string;
  let ok: boolean;

  try {
    const result = await handler(ctx);
    ok = result.ok;
    detail = result.detail ?? (result.ok ? "The job finished." : "The job failed.");
  } catch (error) {
    ok = false;
    detail = error instanceof Error ? error.message : String(error);
  }

  const updated = await withTenant(tenantId, async (tx) => {
    const changed = await tx.jobQueue.updateMany({
      where: {
        id: job.id,
        tenantId,
        status: "running",
        lockToken,
      },
      data: {
        status: ok ? "done" : "failed",
        lockedUntil: null,
        lockToken: null,
        lastError: ok ? null : detail,
      },
    });

    if (changed.count !== 1) return null;

    const row = await tx.jobQueue.findFirst({
      where: { id: job.id, tenantId },
      select: { id: true, kind: true, status: true, attempts: true },
    });
    if (!row) return null;

    await writeAudit(tx, actor, "job.ran_now", "job_queue", job.id, {
      before: { status: job.status, attempts: job.attempts },
      after: { status: row.status, attempts: row.attempts, ok, detail },
    });

    return row;
  });

  if (!updated) {
    return json(
      {
        error:
          "The worker lease expired or was reclaimed while this job was running. Its result was not allowed to overwrite the newer lease.",
      },
      { status: 409 },
    );
  }

  return json({
    ok: updated.status === "done",
    action,
    id: updated.id,
    status: updated.status,
    attempts: updated.attempts,
    detail,
    message: ok
      ? `The ${job.kind} job ran and finished.`
      : `The ${job.kind} job ran and failed: ${detail}`,
  });
}
