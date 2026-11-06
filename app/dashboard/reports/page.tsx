import { requireStaff } from "@/lib/auth";
import { getOverview } from "@/lib/data";
import { formatMoney, formatMoneyCompact } from "@/lib/analytics";
import { Card, Stat, Table, PageHeader, EmptyState } from "@/components/ui";
import { BarChart, LineChart } from "@/components/charts";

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

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="MRR" value={formatMoneyCompact(o.mrrMinor)} tone="good" />
        <Stat label="ARPU" value={formatMoney(o.arpuMinor)} />
        <Stat
          label="Churn rate (30d)"
          value={`${o.churnRatePercent.toFixed(1)}%`}
          tone={o.churnRatePercent > 5 ? "bad" : "good"}
        />
        <Stat
          label="Collection rate"
          value={`${o.collectionRatePercent.toFixed(0)}%`}
          tone={o.collectionRatePercent < 80 ? "warn" : "good"}
        />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title="Net subscriber growth" description="Last 6 months">
          <LineChart
            data={o.growthSeries.map((g) => ({
              label: g.month.slice(5),
              net: g.net,
            }))}
            series={[{ key: "net", color: "#2E9E82", label: "Net change" }]}
            formatValue={(v) => String(v)}
          />
        </Card>

        <Card title="MRR by plan" description="Revenue contribution">
          {o.revenueByPlan.length === 0 ? (
            <EmptyState message="No revenue-bearing subscriptions." />
          ) : (
            <BarChart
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
                <td className="px-3 py-2 font-mono text-rose-400">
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
