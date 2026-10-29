import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { getJobHandler } from "@/lib/worker/registry";
import type { JobContext } from "@/lib/worker/types";

/**
 * Importing a handler module registers its handlers.
 *
 * The dispatcher never switches on the job kind: it looks the handler up in
 * the registry. That is what keeps a new kind from being silently ignored —
 * a kind with no handler is an error here, not a no-op.
 *
 * A track that owns a handler module adds one import line here. Nothing
 * else in the dispatcher has to know that the module exists.
 */
import "@/lib/worker/handlers/billing";
import "@/lib/worker/handlers/usage";
import "@/lib/worker/handlers/notifications";

export const dynamic = "force-dynamic";

/**
 * Worker tick.
 *
 * Claims a batch of queued jobs with FOR UPDATE SKIP LOCKED semantics and
 * processes them. Delivery is at-least-once, so every handler must be
 * idempotent — the unique idempotencyKey on job_queue is what enforces that.
 *
 * Run this on a short interval from the platform's scheduler.
 */
export async function POST() {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const prisma = getPrisma();

  const claimed = await prisma.$queryRaw<
    Array<{
      id: string;
      kind: string;
      payload: unknown;
      attempts: number;
      tenant_id: string;
    }>
  >`
    UPDATE job_queue
    SET status = 'running',
        locked_until = NOW() + INTERVAL '30 seconds',
        attempts = attempts + 1,
        updated_at = NOW()
    WHERE id IN (
      SELECT id FROM job_queue
      WHERE status = 'pending'
        AND run_at <= NOW()
        AND (locked_until IS NULL OR locked_until < NOW())
      ORDER BY run_at
      FOR UPDATE SKIP LOCKED
      LIMIT 10
    )
    RETURNING id, kind, payload, attempts, tenant_id
  `;

  const handled: string[] = [];
  const failed: string[] = [];

  for (const job of claimed) {
    const handler = getJobHandler(job.kind);

    if (!handler) {
      // A job kind nobody handles is a bug, and a bug that costs money is
      // not allowed to pass quietly. The job is marked as failed with the
      // reason, and the reason is in the response.
      const message = `Unknown job kind: ${job.kind}`;
      console.error(`[jobs] ${message} (job ${job.id})`);

      await prisma.jobQueue.update({
        where: { id: job.id },
        data: { status: "failed", lastError: message, lockedUntil: null },
      });

      failed.push(`${job.kind}: ${message}`);
      continue;
    }

    const ctx: JobContext = {
      jobId: job.id,
      kind: job.kind,
      tenantId: job.tenant_id,
      payload: (job.payload ?? {}) as Record<string, unknown>,
      attempts: job.attempts,
    };

    try {
      const result = await handler(ctx);

      // A handler reports a business failure through its result rather than
      // by throwing: the job did not do its work, so it must be retried.
      if (!result.ok) {
        throw new Error(result.detail ?? `${job.kind} reported a failure`);
      }

      await prisma.jobQueue.update({
        where: { id: job.id },
        data: { status: "done", lockedUntil: null },
      });
      handled.push(job.kind);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const exhausted = job.attempts >= 5;

      await prisma.jobQueue.update({
        where: { id: job.id },
        data: exhausted
          ? { status: "failed", lastError: message, lockedUntil: null }
          : {
              status: "pending",
              lastError: message,
              runAt: new Date(
                Date.now() + Math.min(3600, 2 ** job.attempts * 30) * 1000,
              ),
              lockedUntil: null,
            },
      });
      failed.push(`${job.kind}: ${message}`);
    }
  }

  return json({
    claimed: claimed.length,
    handled,
    failed,
  });
}
