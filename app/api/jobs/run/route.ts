/**
 * The worker tick.
 *
 * Claims a batch of queued jobs with FOR UPDATE SKIP LOCKED semantics and
 * processes them. Delivery is at-least-once, so every handler must be
 * idempotent — the unique idempotencyKey on job_queue is what enforces that.
 *
 * TWO WAYS IN, ONE CONTRACT
 *
 * The endpoint answers to two callers:
 *
 *   1. A staff session, which is how scripts/worker.sh drives it today.
 *   2. A bearer token matching CRON_SECRET, which is how Vercel Schedules and
 *      every other scheduler drives it.
 *
 * Both do exactly the same thing afterwards. There is one contract, and
 * two ways of presenting a credential for it.
 *
 * WHY THE SECRET MATTERS
 *
 * Without a scheduler calling this endpoint, NOTHING HAPPENS. No invoices
 * are generated, trials never convert, fair use is never enforced, usage
 * is never rolled up, and notifications are never sent. The handlers are
 * all correct and all registered — nothing calls them. On a deployment
 * with no cron entry in vercel.json, the platform is a database with a
 * pretty interface and no behaviour.
 *
 * WHY THE SECRET MUST NOT BE A PASSWORD
 *
 * A cron secret is a bearer token: whoever holds it can run the worker.
 * The worker performs billing actions. It must therefore be a secret that
 * exists only to be presented to this endpoint, not a staff password that
 * a human types. If it were a password, then every place the password is
 * kept — a shell profile, a CI secret, a runbook, a screen — would also be
 * a place the worker can be run from. A dedicated secret has exactly one
 * job.
 *
 * The comparison is constant-time, so a caller cannot discover the secret
 * by measuring how long a wrong answer takes.
 *
 * THE TENANT QUESTION
 *
 * A cron run is not a session. There is no operator behind it, and there
 * is no tenant for it to belong to. So the runner claims work for EVERY
 * tenant, and each job is then executed inside its own tenant's context.
 *
 * This is the thing to get right. A runner that inherited one tenant's
 * context would process that tenant's jobs and silently starve everybody
 * else — and the symptom would be an operator saying "my invoices stopped
 * being generated" with nothing in the logs to explain it. Every handler
 * receives the tenant id from the job row itself and calls withTenant()
 * with it, so the tenant context is set per job, never inherited.
 */

import { timingSafeEqual } from "node:crypto";
import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { cleanupExpiredLoginAttempts, getPrisma } from "@/lib/db";
import { getJobHandler } from "@/lib/worker/registry";
import { enqueueRecurringJobs } from "@/lib/worker/recurring";
import { limit, BUDGETS } from "@/lib/rate-limit";
import type { JobContext } from "@/lib/worker/types";
import { JOB_LEASE_SECONDS, JOB_MAX_ATTEMPTS } from "@/lib/worker/lease";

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
import "@/lib/worker/handlers/platform";
import "@/lib/worker/handlers/notifications";
import "@/lib/worker/handlers/network";
import "@/lib/worker/handlers/discovery";
import "@/lib/worker/handlers/webhooks";

export const dynamic = "force-dynamic";

/**
 * Compare a presented secret against the configured one.
 *
 * Constant-time, so the answer does not leak the secret through timing.
 * The length check comes first and is allowed to be a fast path: a wrong
 * LENGTH is not a useful signal to an attacker who does not know the
 * length either, and the constant-time comparison below only runs on
 * same-length inputs.
 */
function secretMatches(presented: string, expected: string): boolean {
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(expected, "utf8");

  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Is this request authorised to run the worker?
 *
 * Two ways in: a staff session, or the cron secret.
 *
 * A request that is NEITHER is rejected with 401. A request that presents
 * a bearer token that does not match is also rejected — and it is
 * rejected the same way as no token at all, so the response does not tell
 * a prober whether they were close.
 */
async function authorised(request: Request): Promise<boolean> {
  const header = request.headers.get("authorization");

  if (header && header.toLowerCase().startsWith("bearer ")) {
    const presented = header.slice(7).trim();
    const expected = process.env.CRON_SECRET?.trim();

    if (expected && presented.length > 0) {
      return secretMatches(presented, expected);
    }

    // A bearer token was presented but no secret is configured. That is a
    // misconfiguration, and it must not fall through to "allow" — the
    // request is refused.
    return false;
  }

  // No bearer token: a staff session is the other way in.
  const session = await apiStaff();
  return session !== null;
}

/**
 * Run one tick of the worker.
 */
export async function POST(request: Request) {
  // The cron secret is the crown jewel of this endpoint — it can run
  // billing actions. It is rate limited like everything else, so a stolen
  // secret cannot be used to hammer the database from outside.
  const limited = await limit(request, BUDGETS.worker, {});
  if (limited) return limited;

  if (!(await authorised(request))) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const prisma = getPrisma();

  // The recurring work is enqueued FIRST, before anything is claimed.
  //
  // The order matters. If the claim came first, a tick that found no
  // work would do nothing at all, and on a platform whose queue starts
  // empty — which is every fresh deployment — the recurring jobs would
  // never be created in the first place.
  //
  // Enqueueing first means the first tick creates the recurring work and
  // the second tick picks it up. The alternative, a separate cron entry
  // that seeds the queue, is another thing to deploy, another thing to
  // authenticate, and another thing to forget.
  //
  // A failure here is logged and swallowed. The tick still runs the jobs
  // that are already queued, because a scheduler failure must not stop
  // the platform doing work it already knows about.
  let scheduled: { tenants: number; enqueued: number } | null = null;
  try {
    scheduled = await enqueueRecurringJobs();
  } catch (err) {
    console.error(
      `[jobs] could not enqueue the recurring work: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  // The claim is deliberately NOT inside a tenant transaction.
  //
  // `job_queue` is one of the six tables exempt from FORCED row-level
  // security (migration 0010), precisely because the runner claims work
  // for every operator in one statement. The tenant isolation for the
  // JOB'S OWN DATA happens inside each handler, which calls withTenant()
  // with the tenant id from the job row.
  //
  // So the tenant context is set per job, from the row, and never
  // inherited from the caller. A cron run has no tenant of its own.
  // A worker that died after claiming must not leave the job running forever.
  // Exhausted expired leases are terminal; the remaining expired leases are
  // reclaimed below with a new fencing token.
  await prisma.$executeRaw`
    UPDATE job_queue
    SET status = 'failed',
        last_error = COALESCE(last_error, 'Worker lease expired after maximum attempts'),
        locked_until = NULL,
        lock_token = NULL,
        updated_at = NOW()
    WHERE attempts >= ${JOB_MAX_ATTEMPTS}
      AND (
        (
          status = 'running'
          AND (locked_until IS NULL OR locked_until <= NOW())
        )
        OR (
          status = 'pending'
          AND run_at <= NOW()
        )
      )
  `;

  const claimed = await prisma.$queryRaw<
    Array<{
      id: string;
      kind: string;
      payload: unknown;
      attempts: number;
      tenant_id: string;
      lock_token: string;
    }>
  >`
    UPDATE job_queue
    SET status = 'running',
        locked_until = NOW() + (${JOB_LEASE_SECONDS} * INTERVAL '1 second'),
        lock_token = gen_random_uuid(),
        attempts = attempts + 1,
        last_error = CASE
          WHEN status = 'running' THEN 'Previous worker lease expired; retrying'
          ELSE last_error
        END,
        updated_at = NOW()
    WHERE id IN (
      SELECT id FROM job_queue
      WHERE (
        (
          status = 'pending'
          AND run_at <= NOW()
          AND attempts < ${JOB_MAX_ATTEMPTS}
          AND (locked_until IS NULL OR locked_until <= NOW())
        )
        OR (
          status = 'running'
          AND attempts < ${JOB_MAX_ATTEMPTS}
          AND (locked_until IS NULL OR locked_until <= NOW())
        )
      )
      ORDER BY run_at, created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 10
    )
    RETURNING id, kind, payload, attempts, tenant_id, lock_token
  `;

  const handled: string[] = [];
  const failed: string[] = [];
  let expiredLoginAttemptsDeleted = 0;
  try {
    // The production schedule runs every fifteen minutes. The database DELETE policy permits
    // removal only after the fixed 90-day retention window.
    expiredLoginAttemptsDeleted = await cleanupExpiredLoginAttempts();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[jobs] login telemetry retention failed: ${message}`);
    failed.push(`privacy_retention: ${message}`);
  }

  for (const job of claimed) {
    const handler = getJobHandler(job.kind);

    if (!handler) {
      // A job kind nobody handles is a bug, and a bug that costs money is
      // not allowed to pass quietly. The job is marked as failed with the
      // reason, and the reason is in the response.
      const message = `Unknown job kind: ${job.kind}`;
      console.error(`[jobs] ${message} (job ${job.id})`);

      const marked = await prisma.jobQueue.updateMany({
        where: {
          id: job.id,
          status: "running",
          lockToken: job.lock_token,
        },
        data: {
          status: "failed",
          lastError: message,
          lockedUntil: null,
          lockToken: null,
        },
      });

      failed.push(
        marked.count === 1
          ? `${job.kind}: ${message}`
          : `${job.kind}: worker lease was lost before the unknown job could be marked failed`,
      );
      continue;
    }

    // The tenant comes from the job row, not from the caller. That is what
    // makes a cron run safe: it processes every tenant's work, each in its
    // own context.
    const ctx: JobContext = {
      jobId: job.id,
      kind: job.kind,
      tenantId: job.tenant_id,
      payload: (job.payload ?? {}) as Record<string, unknown>,
      attempts: job.attempts,
      lockToken: job.lock_token,
    };

    try {
      const result = await handler(ctx);

      // A handler reports a business failure through its result rather than
      // by throwing: the job did not do its work, so it must be retried.
      if (!result.ok) {
        throw new Error(result.detail ?? `${job.kind} reported a failure`);
      }

      const completed = await prisma.jobQueue.updateMany({
        where: {
          id: job.id,
          status: "running",
          lockToken: job.lock_token,
        },
        data: {
          status: "done",
          lockedUntil: null,
          lockToken: null,
          lastError: null,
        },
      });
      if (completed.count !== 1) {
        const detail = `${job.kind}: worker lease was lost before completion; another tick may be retrying the job`;
        console.warn(`[jobs] ${detail} (job ${job.id})`);
        failed.push(detail);
        continue;
      }
      handled.push(job.kind);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const exhausted = job.attempts >= JOB_MAX_ATTEMPTS;

      // The backoff is exponential with a cap, and it is jittered. The
      // jitter matters: without it, every job that failed at the same
      // moment comes back at the same moment, and a dependency that was
      // briefly down gets the entire backlog at once.
      const backoffSeconds = Math.min(
        3600,
        2 ** job.attempts * 30 * (0.5 + Math.random()),
      );

      const retried = await prisma.jobQueue.updateMany({
        where: {
          id: job.id,
          status: "running",
          lockToken: job.lock_token,
        },
        data: exhausted
          ? {
              status: "failed",
              lastError: message,
              lockedUntil: null,
              lockToken: null,
            }
          : {
              status: "pending",
              lastError: message,
              runAt: new Date(Date.now() + backoffSeconds * 1000),
              lockedUntil: null,
              lockToken: null,
            },
      });
      if (retried.count !== 1) {
        const detail = `${job.kind}: worker lease was lost while handling the job; another tick may be retrying it`;
        console.warn(`[jobs] ${detail} (job ${job.id})`);
        failed.push(detail);
        continue;
      }
      failed.push(`${job.kind}: ${message}`);
    }
  }

  return json({
    claimed: claimed.length,
    handled,
    failed,
    retention: { expiredLoginAttemptsDeleted },
    ...(scheduled ? { scheduled } : {}),
  });
}
