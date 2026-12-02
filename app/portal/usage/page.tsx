import { Card, Stat, Table, PageHeader } from "@/components/portal-ui";
import { formatBytes } from "@/lib/portal/data";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";

/**
 * The customer's data usage.
 *
 * The cap comes from the plan, and the used figure comes from the rollups.
 * A customer can see both so they know how much room is left before the
 * fair-use policy starts throttling their connection.
 */
export default async function PortalUsagePage() {
  const session = await requirePortalSession();

  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  const usage = overview?.usage ?? [];
  const subscription = overview?.subscriptions[0];

  const current = usage[0];
  const usedBytes = current
    ? current.inputOctets + current.outputOctets
    : 0n;
  const capBytes = subscription?.plan.dataCapBytes ?? 0n;

  const percentUsed =
    capBytes > 0n ? Number((usedBytes * 10000n) / capBytes) / 100 : 0;

  return (
    <>
      <PageHeader
        title="Usage"
        description="Data used against your plan allowance"
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Used this period" value={formatBytes(usedBytes)} />
        <Stat
          label="Allowance"
          value={capBytes > 0n ? formatBytes(capBytes) : "Unlimited"}
          hint={subscription?.plan.name ?? "No plan"}
        />
        <Stat
          label="Percentage used"
          value={`${percentUsed.toFixed(1)}%`}
          tone={percentUsed >= 100 ? "bad" : percentUsed >= 80 ? "warn" : "good"}
        />
      </div>

      <Card title="History">
        {usage.some((row) => row.estimated) ? (
          <p className="mb-3 text-sm text-ink-muted">
            Some periods are estimates. This happens when the router has no counter reading exactly at a billing boundary or a session ends before its final counters can be collected.
          </p>
        ) : null}
        <Table headers={["Period", "Download", "Upload", "Total", "Time online", "Measurement"]} empty="No usage recorded yet.">
          {usage.map((u) => (
            <tr key={`${u.subscriptionId}-${u.periodStart.toISOString()}`}>
              <td className="px-3 py-2 text-ink">
                {u.periodStart.toISOString().slice(0, 10)}
                {" → "}
                {u.periodEnd.toISOString().slice(0, 10)}
              </td>
              <td className="px-3 py-2 font-mono text-ink-muted">
                {formatBytes(u.inputOctets)}
              </td>
              <td className="px-3 py-2 font-mono text-ink-muted">
                {formatBytes(u.outputOctets)}
              </td>
              <td className="px-3 py-2 font-mono text-ink">
                {formatBytes(u.inputOctets + u.outputOctets)}
              </td>
              <td className="px-3 py-2 text-ink-muted">
                {Math.round(u.sessionSeconds / 60)} min
              </td>
              <td className="px-3 py-2 text-ink-muted">
                {u.estimated ? "Estimated" : "Observed"}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
