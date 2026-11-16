import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listSubscribers, subscriberFacts, subscriberSales } from "@/lib/data";
import {
  METRICS,
  selectMetric,
  type SubscriberMetric,
} from "@/lib/subscriber-metrics";
import { SubscriberHealth } from "@/components/subscriber-health";
import { formatMoney } from "@/lib/analytics";
import { trialDaysRemaining } from "@/lib/billing/trial";
import {
  Card,
  Table,
  Badge,
  PageHeader,
  EmptyState,
} from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SubscribersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; metric?: string }>;
}) {
  const { q, status, metric } = await searchParams;
  const session = await requireStaff("/dashboard/subscribers");
  const all = await listSubscribers(session);

  // The facts behind the panel: the sessions, the money and the periods.
  //
  // They are read once, and both the panel and the table below it are
  // answered from them — so the number on the panel and the rows in the
  // table are the same question asked twice, at the same moment.
  const now = new Date();
  const [facts, sales] = await Promise.all([
    subscriberFacts(session),
    subscriberSales(session),
  ]);

  // The metric the operator pressed. An unknown metric is not an error;
  // it is the whole list, because a link from somewhere else may carry a
  // metric this page has since renamed.
  const activeMetric: SubscriberMetric =
    METRICS.some((m) => m.key === metric) || metric === "all"
      ? (metric as SubscriberMetric)
      : "all";

  const inMetric = new Set(
    selectMetric(facts, activeMetric, now).map((f) => f.id),
  );

  const filtered = all.filter((s) => {
    if (activeMetric !== "all" && !inMetric.has(s.id)) return false;
    if (status && status !== "all" && s.status !== status) return false;
    if (!q) return true;
    const needle = q.toLowerCase();
    return (
      s.customer.fullName.toLowerCase().includes(needle) ||
      s.customer.accountNumber.toLowerCase().includes(needle) ||
      (s.customer.phone ?? "").includes(needle) ||
      s.radiusUsername.toLowerCase().includes(needle)
    );
  });

  const metricLabel = METRICS.find((m) => m.key === activeMetric)?.label;

  return (
    <>
      <PageHeader
        title="Subscribers"
        description={
          metricLabel
            ? `${filtered.length} shown — ${metricLabel}`
            : `${filtered.length} of ${all.length} shown`
        }
        action={
          <Link
            href="/dashboard/subscribers/new"
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500"
          >
            Add subscriber
          </Link>
        }
      />

      {/* The panel. Every figure in it is a link into the table below. */}
      <div className="mb-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
        <SubscriberHealth
          facts={facts}
          sales={sales}
          activeMetric={activeMetric}
          now={now}
        />
      </div>

      <Card>
        <form method="get" className="mb-4 flex flex-wrap gap-2">
          {activeMetric !== "all" ? (
            <input type="hidden" name="metric" value={activeMetric} />
          ) : null}
          <input
            name="q"
            defaultValue={q ?? ""}
            placeholder="Search name, account, phone, RADIUS user"
            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
          />
          <select
            name="status"
            defaultValue={status ?? "all"}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100"
          >
            {["all", "active", "trial", "suspended", "expired", "pending"].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ),
            )}
          </select>
          <button className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-700">
            Filter
          </button>
          {activeMetric !== "all" ? (
            <Link
              href="/dashboard/subscribers"
              className="rounded-lg border border-zinc-800 px-3 py-1.5 text-sm text-zinc-400 hover:border-emerald-500/60 hover:text-emerald-600"
            >
              Clear the filter
            </Link>
          ) : null}
        </form>

        {filtered.length === 0 ? (
          <EmptyState
            message={
              all.length === 0
                ? "No subscribers yet. Add the first one to get started."
                : "No subscribers match those filters."
            }
            action={
              all.length === 0 ? (
                <Link
                  href="/dashboard/subscribers/new"
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white"
                >
                  Add subscriber
                </Link>
              ) : undefined
            }
          />
        ) : (
          <Table
            headers={[
              "Account",
              "Name",
              "Phone",
              "Plan",
              "Status",
              "Period ends",
              "Price",
            ]}
          >
            {filtered.map((s) => {
              const daysLeft = Math.ceil(
                (s.currentPeriodEnd.getTime() - Date.now()) / 86400000,
              );
              const trialDays = s.trialEndsAt
                ? trialDaysRemaining(s.trialEndsAt)
                : null;

              return (
                <tr key={s.id}>
                  <td className="px-3 py-2">
                    <Link
                      href={`/dashboard/subscribers/${s.id}`}
                      className="font-mono text-emerald-400 hover:underline"
                    >
                      {s.customer.accountNumber}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-zinc-200">
                    {s.customer.fullName}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {s.customer.phone ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-zinc-400">{s.plan.name}</td>
                  <td className="px-3 py-2">
                    <Badge
                      value={s.isTrial ? "trial" : s.status}
                    >
                      {s.isTrial
                        ? `Trial${trialDays !== null && trialDays < 0 ? " (ended)" : ""}`
                        : s.status}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-zinc-400">
                    {s.currentPeriodEnd.toISOString().slice(0, 10)}
                    {daysLeft >= 0 && daysLeft <= 7 && (
                      <span className="ml-1.5 text-[10px] text-amber-400">
                        {daysLeft}d
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {s.plan.priceMinor === 0n
                      ? "Free"
                      : formatMoney(s.plan.priceMinor)}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
