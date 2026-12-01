import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import {
  handlerKinds,
  listQueueJobs,
  queueCounts,
  queueKinds,
  recurringPlan,
} from "@/lib/automation-queue";
import { Card, Table, Badge, PageHeader, EmptyState, StatStrip } from "@/components/ui";
import { AutomationJobActions } from "@/components/automation-job-actions";

export const dynamic = "force-dynamic";

/**
 * The automation desk.
 *
 * The platform's background work is a table in the operator's own database:
 * a job row is written in the same transaction as the change that caused
 * it, so there is no dual write and no Redis. That table is what this
 * screen shows. It is the real queue — what is pending, what is running,
 * what failed, and how many times each job has been retried.
 *
 * There is no invented scheduler here. The recurring plan is read from
 * lib/worker/recurring.ts, the list of handlers from the registry, and the
 * thing that actually drains the queue is named at the bottom of the page:
 * a worker tick, driven by scripts/worker.sh or anything else that POSTs to
 * /api/jobs/run.
 */
export default async function AutomationPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; kind?: string }>;
}) {
  const { status, kind } = await searchParams;
  const session = await requireStaff("/dashboard/automation");

  const [jobs, counts, kinds, plan, handlers] = await Promise.all([
    listQueueJobs(session, { status: status ?? "all", kind: kind ?? "all" }),
    queueCounts(session),
    queueKinds(session),
    Promise.resolve(recurringPlan()),
    Promise.resolve(handlerKinds()),
  ]);

  return (
    <>
      <PageHeader
        title="Automation"
        description="The platform's own background work: what is queued, what is running, and what failed."
      />

      <StatStrip
        className="mb-6"
        stats={[
          { label: "Pending", value: counts.pending, tone: counts.pending > 0 ? "warn" : "neutral" },
          { label: "Running", value: counts.running },
          {
            label: "Failed",
            value: counts.failed,
            tone: counts.failed > 0 ? "bad" : "good",
          },
          {
            label: "Retries",
            value: counts.retries,
            hint: `${counts.attempts} claims in total`,
          },
        ]}
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="The recurring plan"
          description="Read from lib/worker/recurring.ts — the schedule the platform actually runs"
        >
          {plan.length === 0 ? (
            <EmptyState message="No recurring jobs are configured." />
          ) : (
            <Table
              headers={["Job", "Every", "Handler"]}
              columns={[{}, { align: "right" }, {}]}
            >
              {plan.map((job) => (
                <tr key={job.kind}>
                  <td className="px-3 py-2 font-mono text-[12.5px] text-zinc-300">
                    {job.kind}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[12.5px] text-zinc-400">
                    {every(job.everySeconds)}
                  </td>
                  <td className="px-3 py-2">
                    {job.handled ? (
                      <Badge value="active">registered</Badge>
                    ) : (
                      <Badge value="failed">no handler</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )}
          <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">
            The plan is enqueued on every worker tick, so a fresh deployment
            creates the work on its first pass. {handlers.length} handlers are
            registered in total.
          </p>
        </Card>

        <Card
          title="What runs the queue"
          description="The queue is drained by a tick, not by a timer inside the application"
        >
          <ul className="space-y-3 text-[13px] leading-relaxed text-zinc-400">
            <li>
              <span className="text-zinc-200">scripts/worker.sh</span> signs in
              as a staff account and POSTs to{" "}
              <span className="font-mono text-zinc-300">/api/jobs/run</span>{" "}
              on a loop. Run it under systemd — there is an example unit in{" "}
              <span className="font-mono text-zinc-300">scripts/worker.service.example</span>.
            </li>
            <li>
              The same endpoint answers to a bearer token matching{" "}
              <span className="font-mono text-zinc-300">CRON_SECRET</span>, which
              is how an external scheduler drives it.
            </li>
            <li>
              A tick claims up to ten jobs with{" "}
              <span className="font-mono text-zinc-300">FOR UPDATE SKIP LOCKED</span>
              , so two workers can run at once without claiming the same job.
              Each job is then executed inside its own tenant&apos;s context,
              never the caller&apos;s.
            </li>
            <li>
              A job that fails is retried with a jittered exponential backoff
              and given up on after five attempts. The attempt counter in the
              table below is that history.
            </li>
          </ul>
        </Card>
      </div>

      <Card
        title="The queue"
        description={`${jobs.length} shown`}
        action={
          <form method="get" className="flex flex-wrap items-center gap-2">
            <select
              name="status"
              defaultValue={status ?? "all"}
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="all">Every state</option>
              {["pending", "running", "done", "failed"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              name="kind"
              defaultValue={kind ?? "all"}
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="all">Every kind</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>

            <button className="rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700">
              Filter
            </button>
          </form>
        }
      >
        {jobs.length === 0 ? (
          <EmptyState
            message="The queue is empty. It fills on the next worker tick."
            action={
              <Link
                href="/dashboard/capabilities"
                className="rounded-panel border border-zinc-800 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700"
              >
                Back to the capability map
              </Link>
            }
          />
        ) : (
          <Table
            headers={[
              "Job",
              "State",
              "Tries",
              "Due",
              "Payload",
              "Last error",
              "",
            ]}
            columns={[
              {},
              {},
              { align: "right", numeric: true },
              { hideBelow: "lg" },
              { hideBelow: "xl" },
              {},
              {},
            ]}
          >
            {jobs.map((job) => (
              <tr key={job.id} className="transition-colors hover:bg-zinc-800/25">
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12.5px] text-zinc-300">
                  {job.kind}
                </td>
                <td className="px-3 py-2.5">
                  <Badge value={tone(job.status)}>{job.status}</Badge>
                </td>
                <td className="px-3 py-2.5 text-right tabular text-zinc-300">
                  {job.attempts}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                  {job.runAt.toISOString().slice(0, 16).replace("T", " ")}
                </td>
                <td className="max-w-[24ch] truncate px-3 py-2.5 font-mono text-[11.5px] text-zinc-500">
                  {job.payload}
                </td>
                <td className="max-w-[28ch] truncate px-3 py-2.5 text-[12px] text-rose-500">
                  {job.lastError ?? "—"}
                </td>
                <td className="px-3 py-2.5">
                  <AutomationJobActions jobId={job.id} status={job.status} />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

/**
 * An interval, as a person reads it.
 *
 * The platform is honest about the interval because the intervals are
 * chosen: a router is probed every five minutes and the health history is
 * pruned every hour, and both of those matter to somebody waiting for a
 * router to show up as offline.
 */
function every(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86400)}d`;
}

/** The badge tone for a job's state. */
function tone(status: string): string {
  switch (status) {
    case "pending":
      return "pending";
    case "running":
      return "working";
    case "done":
      return "resolved";
    case "failed":
      return "failed";
    default:
      return "unused";
  }
}
