import { requireStaff } from "@/lib/auth";
import { planEconomics } from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { Card, Kpi, Table, PageHeader, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * Plan economics.
 *
 * Committed revenue is what the subscribers on a plan owe this period.
 * Collected is what actually arrived. The gap between them is the plan's
 * problem, and it is the number that says which plan to fix first.
 */
export default async function ProfitabilityPage() {
  const session = await requireStaff("/dashboard/profitability");
  const plans = await planEconomics(session.tenantId);

  const mrr = plans.reduce((sum, p) => sum + p.mrrMinor, 0n);
  const collected = plans.reduce((sum, p) => sum + p.collectedMinor, 0n);
  const arrears = plans.reduce((sum, p) => sum + p.arrearsMinor, 0n);
  const subscribers = plans.reduce((sum, p) => sum + p.subscriberCount, 0);
  const arpa = subscribers > 0 ? mrr / BigInt(subscribers) : 0n;

  return (
    <>
      <PageHeader
        title="Plan economics"
        description="What each plan is worth, and what it is not collecting"
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Committed" value={formatMoney(mrr)} hint="What the month should yield" />
        <Kpi
          label="Collected"
          value={formatMoney(collected)}
          tone={collected >= mrr ? "good" : "warn"}
          hint="What actually arrived"
        />
        <Kpi
          label="Uncollected"
          value={formatMoney(mrr - collected)}
          tone={mrr > collected ? "bad" : "good"}
          hint="The gap, before arrears"
        />
        <Kpi label="Average revenue" value={formatMoney(arpa)} hint="Per active subscriber" />
      </div>

      <Card title="By plan" description="Sorted by what each plan brings in">
        {plans.length === 0 ? (
          <EmptyState message="No plans yet. Create a plan and the economics follow." />
        ) : (
          <Table headers={["Plan", "Subscribers", "Committed", "Collected", "Per subscriber", "Arrears"]}>
            {plans.map((plan) => (
              <tr key={plan.planId}>
                <td className="px-3 py-2 text-zinc-200">{plan.planName}</td>
                <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                  {plan.subscriberCount}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-200 tabular">
                  {formatMoney(plan.mrrMinor)}
                </td>
                <td
                  className={`px-3 py-2 font-mono tabular ${
                    plan.collectedMinor >= plan.mrrMinor
                      ? "text-emerald-400"
                      : "text-amber-400"
                  }`}
                >
                  {formatMoney(plan.collectedMinor)}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                  {formatMoney(plan.arpaMinor)}
                </td>
                <td
                  className={`px-3 py-2 font-mono tabular ${
                    plan.arrearsMinor > 0n ? "text-rose-400" : "text-zinc-600"
                  }`}
                >
                  {formatMoney(plan.arrearsMinor)}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
