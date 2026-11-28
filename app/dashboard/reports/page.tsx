import { requireStaff } from "@/lib/auth";
import { getOverview } from "@/lib/data";
import { formatMoney, formatMoneyCompact, monthLabel } from "@/lib/analytics";
import { Card, StatStrip, Table, PageHeader, EmptyState } from "@/components/ui";
import { HorizontalBarChart, LineChart } from "@/components/charts";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const session = await requireStaff("/dashboard/reports");
  const o = await getOverview(session);

  return (
    <>
      <PageHeader
        title="Reports"
        description="Revenue, subscriber movement and collections"
      />

      <StatStrip
        className="mb-6"
        stats={[
                { label: "MRR", value: formatMoneyCompact(o.mrrMinor), tone: "good" },
                { label: "ARPU", value: formatMoney(o.arpuMinor) },
                { label: "Churn rate (30d)", value: `${o.churnRatePercent.toFixed(1)}%`, tone: o.churnRatePercent > 5 ? "bad" : "good" },
                { label: "Collection rate", value: `${o.collectionRatePercent.toFixed(0)}%`, tone: o.collectionRatePercent < 80 ? "warn" : "good" },
        ]}
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title="Net subscriber growth" description="Last 6 months">
          <LineChart
            data={o.growthSeries.map((g) => ({
              label: monthLabel(g.month),
              net: g.net,
            }))}
            series={[{ key: "net", color: "var(--c-chart-1)", label: "Net change" }]}
            formatValue={(v) => String(v)}
          />
        </Card>

        <Card title="MRR by plan" description="Revenue contribution">
          {o.revenueByPlan.length === 0 ? (
            <EmptyState message="No revenue-bearing subscriptions." />
          ) : (
            <HorizontalBarChart
              data={o.revenueByPlan.map((p) => ({
                label: p.plan,
                value: Number(p.mrrMinor / 100n),
              }))}
              formatValue={(v) => `KES ${v.toLocaleString("en-KE")}`}
            />
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Subscriber movement" description="Last 6 months">
          <Table headers={["Month", "Added", "Churned", "Net"]}>
            {o.growthSeries.map((g) => (
              <tr key={g.month}>
                <td className="px-3 py-2 font-mono text-zinc-400">{g.month}</td>
                <td className="px-3 py-2 font-mono text-emerald-400">
                  +{g.added}
                </td>
                <td className="px-3 py-2 font-mono text-rose-500">
                  -{g.churned}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-200">
                  {g.net >= 0 ? "+" : ""}
                  {g.net}
                </td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Arrears ageing" description="Unpaid by age">
          {o.arrears.every((b) => b.count === 0) ? (
            <EmptyState message="Nothing outstanding." />
          ) : (
            <Table headers={["Bucket", "Invoices", "Amount"]}>
              {o.arrears.map((b) => (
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
      </div>
    </>
  );
}
