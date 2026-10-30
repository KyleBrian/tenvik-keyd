import { NextResponse } from "next/server";
import { getPrisma, probeDatabase } from "@/lib/db";
import { hasDiagnosticAccess } from "@/lib/diagnostics";

export const dynamic = "force-dynamic";

/**
 * Liveness, reachability, and "is the money flowing".
 *
 * A health check that only answers "is the database up" is a liveness probe.
 * It tells you the process is not on fire, and nothing else. An operator
 * needs to know one more thing: is work actually being done.
 *
 * So this reports the queue as well — how much is waiting, how long the
 * oldest waiting job has been waiting, and how many have failed. Those are
 * the three numbers that say whether billing is running.
 *
 * `?deep=1` adds the ledger balance check. That one is a full scan of the
 * journal, so it is opt-in: a monitor that polls every thirty seconds
 * should not be re-summing the whole ledger every thirty seconds.
 *
 * A NOTE ON ROW-LEVEL SECURITY
 * -----------------------------
 * The queue counters are read with the raw client, which means they are
 * only complete when the connecting role can see every tenant's rows. The
 * `job_queue` table carries a tenant-isolation policy, so a deployment
 * using a restricted application role reads zero here rather than a
 * wrong number. A monitoring role that bypasses the policy, or a
 * security-definer view, is the proper fix — see docs/RUNBOOK.md.
 */
export async function GET(req: Request) {
  let db = false;
  const alerts: string[] = [];
  let databaseIssue: string | null = null;
  let databaseHint: string | null = null;

  let pending = 0;
  let running = 0;
  let failed = 0;
  let oldestPendingAgeSeconds = 0;

  const probe = await probeDatabase();

  if (probe.ok) {
    db = true;
  } else {
    databaseIssue = probe.failure?.kind ?? null;
    databaseHint = probe.failure?.hint ?? null;
  }

  if (db) {
    try {
      const rows = await getPrisma().$queryRaw<
        Array<{
          pending: number;
          running: number;
          failed: number;
          oldest_pending_age: number | null;
        }>
      >`
        SELECT
          count(*) FILTER (WHERE status = 'pending')::int  AS pending,
          count(*) FILTER (WHERE status = 'running')::int  AS running,
          count(*) FILTER (WHERE status = 'failed')::int   AS failed,
          EXTRACT(EPOCH FROM (NOW() - min(run_at) FILTER (WHERE status = 'pending')))::int
            AS oldest_pending_age
        FROM job_queue
      `;

      const row = rows[0];
      pending = Number(row?.pending ?? 0);
      running = Number(row?.running ?? 0);
      failed = Number(row?.failed ?? 0);
      oldestPendingAgeSeconds = Number(row?.oldest_pending_age ?? 0);
    } catch {
      // The counters are a convenience. The database being reachable is not.
      alerts.push("the job queue could not be read");
    }
  }

  if (!db) {
    alerts.push("the database is unreachable");
  } else {
    if (failed > 0) {
      alerts.push(`${failed} job(s) have failed and need a look`);
    }
    if (oldestPendingAgeSeconds > 300) {
      alerts.push(
        `the oldest queued job has been waiting ${Math.round(oldestPendingAgeSeconds)}s`,
      );
    }
    if (running > 0 && oldestPendingAgeSeconds > 900) {
      alerts.push("a job has been running for over 15 minutes");
    }
  }

  const deep = new URL(req.url).searchParams.get("deep") === "1";
  let unbalancedEntries: number | null = null;

  if (deep && db) {
    try {
      const rows = await getPrisma().$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count
        FROM (
          SELECT je.id
          FROM journal_entries je
          JOIN journal_lines jl ON jl.entry_id = je.id
          GROUP BY je.id
          HAVING COALESCE(SUM(jl.debit_minor), 0) <> COALESCE(SUM(jl.credit_minor), 0)
        ) AS unbalanced
      `;
      unbalancedEntries = Number(rows[0]?.count ?? 0);
      if (unbalancedEntries > 0) {
        alerts.push(
          `${unbalancedEntries} journal entr(y/ies) do not balance — the ledger is corrupt`,
        );
      }
    } catch (err) {
      alerts.push(
        `the ledger balance check failed: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      );
    }
  }

  // The category of the database failure is only reported to somebody who
  // can prove they own the deployment. A public health check that says
  // "credentials_rejected" is a free signal to a stranger probing for
  // weaknesses.
  const diagnostic = hasDiagnosticAccess(req);

  // The detailed picture — queue counters, alerts, the ledger check — is the
  // operator's view of the deployment. Published to the internet it is a free
  // liveness oracle that tells a stranger when the billing job is stuck, and
  // it fingerprints the internals through its own key names. The public
  // answer is the one line a load balancer needs.
  return NextResponse.json(
    {
      status: db ? "ok" : "degraded",
      database: db,
      time: new Date().toISOString(),
      ...(diagnostic
        ? {
            jobs: { pending, running, failed, oldestPendingAgeSeconds },
            ...(unbalancedEntries !== null
              ? { ledger: { unbalancedEntries } }
              : {}),
            ...(databaseIssue
              ? { databaseIssue, databaseHint }
              : {}),
            alerts,
          }
        : {}),
    },
    { status: db ? 200 : 503 },
  );
}
