import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { getOverview } from "@/lib/data";
import {
  formatMoney,
  formatMoneyCompact,
  formatBytes,
  monthLabel,
} from "@/lib/analytics";
import { getAdvancedReports } from "@/lib/reports-advanced";
import { Card, StatStrip, Table, PageHeader, EmptyState, Badge } from "@/components/ui";
import { HorizontalBarChart, LineChart } from "@/components/charts";

export const dynamic = "force-dynamic";

/**
 * The reports.
 *
 * Two halves. The first is the operating picture — MRR, movement, what is
 * owed — and it is what the operator opens the screen for.
 *
 * The second is the advanced half: cohorts, retention, plan economics,
 * network utilisation and the dunning's recovery rate. The arithmetic for
 * all of it lives in lib/analytics/advanced.ts, which is pure and states
 * its own boundary: a subscription that ended during a month counts as
 * churn in THAT month and only that month. That boundary is the difference
 * between a churn rate of 4% and one of 11%, so it is worth knowing which
 * one is on the screen.
 *
 * EVERY FIGURE HERE IS A COUNT OF ROWS
 *
 * Where a number cannot be computed from the rows — the payback period on
 * a customer whose acquisition cost was never recorded — the panel says
 * "not tracked" rather than showing a zero that means nothing.
 */
export default async function ReportsPage() {
  const session = await requireStaff("/dashboard/reports");

  const [o, advanced] = await Promise.all([
    getOverview(session),
    getAdvancedReports(session),
  ]);

  return (
    <>
      <PageHeader
        title="Reports"
        description="Revenue, subscriber movement, cohorts, retention, plan economics and network utilisation"
        action={<ExportLinks />}
      />

      <StatStrip
        className="mb-6"
        stats={[
          {
            label: "MRR",
            value: formatMoneyCompact(o.mrrMinor),
            tone: "good",
          },
          { label: "ARPU", value: formatMoney(o.arpuMinor) },
          {
            label: "Churn rate (30d)",
            value: `${o.churnRatePercent.toFixed(1)}%`,
            tone: o.churnRatePercent > 5 ? "bad" : "good",
          },
          {
            label: "Collection rate",
            value: `${o.collectionRatePercent.toFixed(0)}%`,
            tone: o.collectionRatePercent < 80 ? "warn" : "good",
          },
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

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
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

      {/* ---------------------------------------------------------------
          THE ADVANCED HALF
          --------------------------------------------------------------- */}

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Churn and retention"
          description="A subscription that ended during a month counts as churn in that month, and only that month"
        >
          {advanced.churn.length === 0 ? (
            <EmptyState message="No subscriptions to measure." />
          ) : (
            <>
              <LineChart
                data={advanced.churn.map((point) => ({
                  label: monthLabel(point.month),
                  logo: point.logoChurnPercent,
                }))}
                series={[
                  {
                    key: "logo",
                    color: "var(--c-chart-1)",
                    label: "Logo churn %",
                  },
                ]}
                formatValue={(v) => `${v.toFixed(1)}%`}
              />

              <Table
                headers={[
                  "Month",
                  "At risk",
                  "Churned",
                  "Added",
                  "Logo churn",
                  "Revenue churn",
                ]}
                columns={[
                  {},
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                ]}
              >
                {advanced.churn.map((point) => (
                  <tr key={point.month}>
                    <td className="px-3 py-2 font-mono text-zinc-400">
                      {point.month}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-400">
                      {point.atRisk}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-rose-500">
                      {point.churned}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-emerald-400">
                      +{point.added}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-200">
                      {point.logoChurnPercent.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-400">
                      {point.revenueChurnPercent.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </Table>
            </>
          )}
        </Card>

        <Card
          title="Cohorts"
          description="How the customers who joined together have behaved"
        >
          {advanced.cohorts.length === 0 ? (
            <EmptyState message="No cohorts yet." />
          ) : (
            <Table
              headers={[
                "Cohort",
                "Size",
                "Retained",
                "Retention",
                "ARPU",
                "Avg life",
              ]}
              columns={[
                {},
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
              ]}
            >
              {advanced.cohorts.map((row) => (
                <tr key={row.cohort}>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {row.cohort}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {row.size}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {row.retained}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-200">
                    {row.retentionPercent.toFixed(0)}%
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-300">
                    {formatMoney(row.arpuMinor)}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-500">
                    {row.averageLifetimeMonths.toFixed(1)}m
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Plan economics"
          description="What each package brings in, and what it is not collecting"
        >
          {advanced.planEconomics.length === 0 ? (
            <EmptyState message="No plans with subscribers." />
          ) : (
            <Table
              headers={[
                "Plan",
                "Subscribers",
                "MRR",
                "Collected",
                "ARPA",
                "Arrears",
              ]}
              columns={[
                {},
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
              ]}
            >
              {advanced.planEconomics.map((row) => (
                <tr key={row.planId}>
                  <td className="px-3 py-2 text-zinc-200">{row.planName}</td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {row.subscriberCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-200">
                    {formatMoney(row.mrrMinor)}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {formatMoney(row.collectedMinor)}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {formatMoney(row.arpaMinor)}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-500">
                    {formatMoney(row.arrearsMinor)}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card
          title="Retention by plan"
          description="How much of each package's book is still earning"
        >
          {advanced.planRetention.length === 0 ? (
            <EmptyState message="No subscriptions to measure." />
          ) : (
            <Table
              headers={["Plan", "Subscribers", "Retained", "Retention", "ARPU"]}
              columns={[
                {},
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
              ]}
            >
              {advanced.planRetention.map((row) => (
                <tr key={row.plan}>
                  <td className="px-3 py-2 text-zinc-200">{row.plan}</td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {row.subscribers}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {row.retained}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-200">
                    {row.retentionPercent.toFixed(0)}%
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-300">
                    {formatMoney(row.arpuMinor)}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Network utilisation"
          description={`What the network carried in the last ${advanced.network.windowDays} days`}
        >
          {advanced.network.sessions === 0 ? (
            <EmptyState message="No sessions in that window." />
          ) : (
            <>
              <div className="mb-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <Figure
                  label="Sessions"
                  value={String(advanced.network.sessions)}
                />
                <Figure
                  label="Subscribers seen"
                  value={String(advanced.network.subscribersSeen)}
                />
                <Figure
                  label="Traffic"
                  value={formatBytes(advanced.network.totalBytes)}
                />
                <Figure
                  label="Average session"
                  value={`${Math.round(advanced.network.averageSessionSeconds / 60)}m`}
                />
              </div>

              <Table headers={["Site", "Subscribers", "Sessions", "Traffic"]}>
                {advanced.network.bySite.map((row) => (
                  <tr key={row.site}>
                    <td className="px-3 py-2 text-zinc-300">{row.site}</td>
                    <td className="px-3 py-2 text-right tabular text-zinc-400">
                      {row.subscribers}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-400">
                      {row.sessions}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-200">
                      {formatBytes(row.bytes)}
                    </td>
                  </tr>
                ))}
              </Table>

              <Table headers={["Access", "Subscribers", "Sessions", "Traffic"]}>
                {advanced.network.byAccessType.map((row) => (
                  <tr key={row.accessType}>
                    <td className="px-3 py-2 text-zinc-300">{row.accessType}</td>
                    <td className="px-3 py-2 text-right tabular text-zinc-400">
                      {row.subscribers}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-400">
                      {row.sessions}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-200">
                      {formatBytes(row.bytes)}
                    </td>
                  </tr>
                ))}
              </Table>
            </>
          )}
        </Card>

        <Card
          title="What the cap is worth"
          description="How much of what they bought the customers actually use"
        >
          {advanced.usage.length === 0 ? (
            <EmptyState message="No metered usage yet." />
          ) : (
            <Table
              headers={["Plan", "Subscribers", "Average used", "Peak", "At cap"]}
              columns={[
                {},
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
                { align: "right", numeric: true },
              ]}
            >
              {advanced.usage.map((row) => (
                <tr key={row.plan}>
                  <td className="px-3 py-2 text-zinc-200">{row.plan}</td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {row.subscribers}
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-300">
                    {row.averageUsedPercent.toFixed(0)}%
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-400">
                    {row.peakUsedPercent.toFixed(0)}%
                  </td>
                  <td className="px-3 py-2 text-right tabular text-zinc-500">
                    {row.atCap}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Did the dunning work?"
          description="Recovery rate, not message count"
        >
          {advanced.dunning.actions === 0 ? (
            <EmptyState message="Nothing has been chased." />
          ) : (
            <>
              <div className="mb-4 grid grid-cols-3 gap-x-6 gap-y-3">
                <Figure label="Actions" value={String(advanced.dunning.actions)} />
                <Figure
                  label="Recovery rate"
                  value={`${advanced.dunning.recoveryRatePercent.toFixed(0)}%`}
                />
                <Figure
                  label="Written off"
                  value={formatMoney(advanced.dunning.writtenOffMinor)}
                />
              </div>

              <Table
                headers={["Action", "Channel", "Amount", "Recovered", "Sent"]}
                columns={[
                  {},
                  { hideBelow: "lg" },
                  { align: "right", numeric: true },
                  {},
                  { hideBelow: "lg" },
                ]}
              >
                {advanced.dunning.records.slice(0, 25).map((row, index) => (
                  <tr key={`${row.sentAt.toISOString()}-${index}`}>
                    <td className="px-3 py-2">
                      <Badge
                        value={
                          row.action === "write_off"
                            ? "write_off"
                            : row.action === "escalate"
                              ? "escalate"
                              : row.action === "suspend"
                                ? "suspended"
                                : "reminder"
                        }
                      >
                        {row.action.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-zinc-500">{row.channel}</td>
                    <td className="px-3 py-2 text-right tabular text-zinc-300">
                      {formatMoney(row.amountMinor)}
                    </td>
                    <td className="px-3 py-2">
                      {row.recovered ? (
                        <Badge value="paid">recovered</Badge>
                      ) : (
                        <Badge value="unpaid">outstanding</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[12px] text-zinc-500">
                      {row.sentAt.toISOString().slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </Table>
            </>
          )}
        </Card>

        <div className="flex flex-col gap-4">
          <Card
            title="What a customer is worth"
            description="Measured from the subscriptions that have ended, not the ones still running"
          >
            <div className="grid grid-cols-3 gap-x-6 gap-y-3">
              <Figure
                label="Lifetime value"
                value={formatMoney(advanced.lifetime.ltvMinor)}
              />
              <Figure
                label="Average life"
                value={`${advanced.lifetime.averageLifetimeMonths.toFixed(1)}m`}
              />
              <Figure
                label="Payback"
                value={
                  advanced.lifetime.paybackMonths === null
                    ? "Not tracked"
                    : `${advanced.lifetime.paybackMonths.toFixed(1)}m`
                }
              />
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">
              {advanced.lifetime.acquisitionTracked
                ? "Acquisition cost is tracked, so the payback period is measured against it."
                : "Acquisition cost is not tracked on this platform, so there is no honest payback figure to show — only what the customer pays."}
            </p>
          </Card>

          <Card
            title="Where the revenue is going"
            description="Committed, at risk, and projected at the historical churn rate"
          >
            {advanced.forecast.length === 0 ? (
              <EmptyState message="Nothing to project." />
            ) : (
              <Table
                headers={["Month", "Committed", "At risk", "Projected"]}
                columns={[
                  {},
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                ]}
              >
                {advanced.forecast.map((point) => (
                  <tr key={point.month}>
                    <td className="px-3 py-2 font-mono text-zinc-400">
                      {point.month}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-200">
                      {formatMoney(point.committedMinor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-500">
                      {formatMoney(point.atRiskMinor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-emerald-400">
                      {formatMoney(point.projectedMinor)}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">
              Committed is what the platform will bill from the subscriptions
              that exist now. At risk is the ceiling if every subscriber
              renewed. Projected applies the measured churn rate to the
              committed figure — it is a projection, not a promise, and it is
              labelled as one.
            </p>
          </Card>
        </div>
      </div>

      <Card
        title="More of this"
        description="The same figures, as a file"
      >
        <p className="text-[13px] leading-relaxed text-zinc-400">
          Every export is the same query the panel above is built from, so a
          file and a screen can never disagree. Money goes out in minor
          units — the header says which — because a cell with{" "}
          <span className="font-mono text-zinc-300">&quot;KES 1,500.00&quot;</span> in
          it is a cell a spreadsheet cannot sum.
        </p>
        <div className="mt-3">
          <ExportLinks bare />
        </div>
      </Card>
    </>
  );
}

/** One figure, in a row of figures. */
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[12px] text-zinc-500">{label}</div>
      <div className="mt-1 truncate text-[20px] font-medium leading-none tabular text-zinc-100">
        {value}
      </div>
    </div>
  );
}

/**
 * The export links.
 *
 * Plain anchors rather than a router: these are downloads, and a client-side
 * navigation to a file is a navigation that renders nothing.
 */
function ExportLinks({ bare = false }: { bare?: boolean }) {
  const reports: Array<{ report: string; label: string }> = [
    { report: "cohorts", label: "Cohorts" },
    { report: "churn", label: "Churn" },
    { report: "plans", label: "Plan economics" },
    { report: "plan-retention", label: "Retention by plan" },
    { report: "network", label: "Network utilisation" },
    { report: "dunning", label: "Dunning" },
    { report: "usage", label: "Cap usage" },
  ];

  const links = reports.map((item) => (
    <a
      key={item.report}
      href={`/api/reports/export?report=${item.report}`}
      className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[12.5px] font-medium text-zinc-300 transition-colors hover:border-emerald-500/40 hover:text-emerald-400"
    >
      {item.label}
    </a>
  ));

  if (bare) {
    return <div className="flex flex-wrap gap-2">{links}</div>;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {links}
      <Link
        href="/dashboard/attention"
        className="rounded-panel border border-zinc-800 px-3 py-1.5 text-[12.5px] font-medium text-zinc-500 hover:border-zinc-700 hover:text-zinc-200"
      >
        Action centre
      </Link>
    </div>
  );
}
