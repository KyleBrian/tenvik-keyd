import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { getOverview, getSubscriberCounts, getNetworkStatus } from "@/lib/data";
import {
  attentionSummary,
  prioritise,
  attentionCount,
  ATTENTION_LINKS,
} from "@/lib/console/insights";
import { formatMoney, formatMoneyCompact } from "@/lib/analytics";
import { trialDaysRemaining } from "@/lib/billing/trial";
import {
  Card,
  Stat,
  Badge,
  Table,
  PageHeader,
  EmptyState,
} from "@/components/ui";
import { BarChart, DonutChart, LineChart } from "@/components/charts";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const { denied } = await searchParams;
  const session = await requireStaff("/dashboard");

  const [overview, counts, network, attention] = await Promise.all([
    getOverview(session),
    getSubscriberCounts(session),
    getNetworkStatus(session),
    attentionSummary(session.tenantId),
  ]);

  // Worst first, so the band under the header is the one thing an operator
  // reads before anything else.
  const attentionItems = prioritise(attention);

  const statusBreakdown = [
    {
      label: "Active",
      value: overview.activeSubscribers,
      color: "#45AC87",
    },
    {
      label: "Trial",
      value: overview.trialSubscribers,
      color: "#38bdf8",
    },
    {
      label: "Suspended",
      value: overview.suspendedSubscribers,
      color: "#fb7185",
    },
  ];

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`${session.tenantName} — live operational view`}
        action={
          <Link
            href="/dashboard/reports"
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-700"
          >
            Full reports
          </Link>
        }
      />

      {denied && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          Your role does not have permission to open that page.
        </div>
      )}

      {attentionItems.length > 0 && (
        <section className="mb-4 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50 shadow-console">
          <div className="flex items-center justify-between border-b border-zinc-800/70 px-5 py-3">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
              </span>
              <h2 className="text-sm font-semibold text-zinc-100">
                {attentionCount(attentionItems)} things need you
              </h2>
            </div>
            <Link
              href="/dashboard/attention"
              className="text-xs text-zinc-400 transition hover:text-emerald-400"
            >
              Action centre →
            </Link>
          </div>
          <ul className="divide-y divide-zinc-800/70">
            {attentionItems.slice(0, 4).map((item) => {
              const link = ATTENTION_LINKS[item.kind];
              return (
                <li key={item.kind}>
                  <Link
                    href={link?.href ?? "/dashboard/attention"}
                    className="flex items-center gap-3 px-5 py-2.5 transition hover:bg-zinc-900/80"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        item.severity === "bad"
                          ? "bg-rose-400"
                          : item.severity === "warn"
                            ? "bg-amber-400"
                            : "bg-zinc-600"
                      }`}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm text-zinc-300">
                      {item.label}
                    </span>
                    <span className="shrink-0 font-mono text-xs text-zinc-500 tabular">
                      {item.itemCount}
                    </span>
                    {item.amountMinor > 0n && (
                      <span className="shrink-0 font-mono text-xs text-zinc-400 tabular">
                        {formatMoney(item.amountMinor)}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Active subscribers"
          value={overview.activeSubscribers}
          hint={`${counts.expiringSoon} expiring within 7 days`}
        />
        <Stat
          label="MRR"
          value={formatMoneyCompact(overview.mrrMinor)}
          hint={`ARPU ${formatMoney(overview.arpuMinor)}`}
          tone="good"
        />
        <Stat
          label="Outstanding"
          value={formatMoneyCompact(overview.outstandingMinor)}
          hint={`${overview.collectionRatePercent.toFixed(0)}% collected`}
          tone={overview.outstandingMinor > 0n ? "warn" : "good"}
        />
        <Stat
          label="Net growth (30d)"
          value={`${overview.netGrowthLast30 >= 0 ? "+" : ""}${overview.netGrowthLast30}`}
          hint={`${overview.newLast30} new · ${overview.churnedLast30} churned`}
          tone={overview.netGrowthLast30 >= 0 ? "good" : "bad"}
        />
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card
          title="Subscriber growth"
          description="Added versus churned, last 6 months"
          className="lg:col-span-2"
        >
          <LineChart
            data={overview.growthSeries.map((g) => ({
              label: g.month.slice(5),
              added: g.added,
              churned: -g.churned,
            }))}
            series={[
              { key: "added", color: "#45AC87", label: "Added" },
              { key: "churned", color: "#fb7185", label: "Churned" },
            ]}
          />
        </Card>

        <Card title="Subscriber mix">
          {statusBreakdown.every((s) => s.value === 0) ? (
            <EmptyState message="No subscribers yet." />
          ) : (
            <DonutChart data={statusBreakdown} />
          )}
        </Card>
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card
          title="Arrears ageing"
          description="Unpaid invoices by how overdue they are"
          action={
            <Link
              href="/dashboard/invoices"
              className="text-xs text-zinc-400 hover:text-emerald-400"
            >
              View invoices
            </Link>
          }
        >
          {overview.arrears.every((b) => b.count === 0) ? (
            <EmptyState message="Nothing outstanding. Every invoice is settled." />
          ) : (
            <Table headers={["Bucket", "Invoices", "Amount"]}>
              {overview.arrears.map((b) => (
                <tr key={b.label}>
                  <td className="px-3 py-2 text-zinc-300">{b.label}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">{b.count}</td>
                  <td className="px-3 py-2 font-mono text-zinc-200">
                    {formatMoney(b.amountMinor)}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card
          title="Revenue by plan"
          description="MRR contribution per package"
        >
          {overview.revenueByPlan.length === 0 ? (
            <EmptyState message="No revenue-bearing subscriptions." />
          ) : (
            <BarChart
              data={overview.revenueByPlan.map((p) => ({
                label: p.plan,
                value: Number(p.mrrMinor / 100n),
              }))}
              formatValue={(v) => `KSh ${v.toLocaleString("en-KE")}`}
            />
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          title="Network"
          action={
            <Link
              href="/dashboard/network"
              className="text-xs text-zinc-400 hover:text-emerald-400"
            >
              Open
            </Link>
          }
        >
          <dl className="space-y-2 text-sm">
            <Row label="Active routers" value={network.devices} />
            <Row label="Usage records" value={network.liveSessions} />
            <Row label="Open tickets" value={network.openTickets} />
          </dl>

          {network.routers.length > 0 && (
            <ul className="mt-3 space-y-2 border-t border-zinc-800 pt-3">
              {network.routers.map((r) => (
                <li key={r.id} className="text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-300">{r.nasName}</span>
                    <span
                      className={
                        r.wiringStatus === "wired"
                          ? "text-emerald-400"
                          : "text-amber-400"
                      }
                    >
                      {r.wiringStatus === "wired" ? "wired" : "not wired"}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-zinc-600">
                    {r.ipAddress ?? "—"}
                    {r.lastVerifiedAt
                      ? ` · checked ${r.lastVerifiedAt
                          .toISOString()
                          .slice(0, 16)
                          .replace("T", " ")}`
                      : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Trials"
          description="14-day free trials on the platform"
          action={
            <Link
              href="/dashboard/subscriptions"
              className="text-xs text-zinc-400 hover:text-emerald-400"
            >
              Open
            </Link>
          }
        >
          <dl className="space-y-2 text-sm">
            <Row label="In trial" value={overview.trialSubscribers} />
            <Row
              label="Auto-convert enabled"
              value="per subscription"
            />
          </dl>
        </Card>

        <Card
          title="Getting started"
          description="Order of operations for a new operator"
          action={
            <Link
              href="/dashboard/setup"
              className="text-xs text-emerald-400 hover:text-emerald-300"
            >
              Open setup guide
            </Link>
          }
        >
          <ol className="space-y-1.5 text-sm text-zinc-400">
            <li>1. Configure M-Pesa in Settings</li>
            <li>2. Register the router as a RADIUS client</li>
            <li>3. Create plans with RADIUS groups</li>
            <li>4. Add subscribers, optionally on a free trial</li>
            <li>5. Test connectivity from Network</li>
          </ol>
        </Card>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="font-mono text-zinc-200">{value}</dd>
    </div>
  );
}
