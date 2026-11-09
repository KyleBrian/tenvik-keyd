import { requireStaff } from "@/lib/auth";
import {
  provisioningHealth,
  provisioningIssues,
  PROVISION_LABELS,
} from "@/lib/console/insights";
import { Card, StatStrip, Table, Badge, PageHeader, EmptyState } from "@/components/ui";
import { MixStrip } from "@/components/charts";

export const dynamic = "force-dynamic";

const STATE_COLOURS: Record<string, string> = {
  applied: "#2E9E82",
  pending: "#D98B5A",
  failed: "#E06865",
  drifted: "#8A97A6",
};

/**
 * Provisioning health.
 *
 * A subscriber whose setup failed cannot connect, and they will phone about
 * it. Before this screen existed, the platform could not tell that apart
 * from a subscriber whose password was simply not accepted.
 */
export default async function ProvisioningPage() {
  const session = await requireStaff("/dashboard/provisioning");
  const [states, issues] = await Promise.all([
    provisioningHealth(session.tenantId),
    provisioningIssues(session.tenantId),
  ]);

  const byState = (state: string) =>
    states.find((entry) => entry.state === state)?.itemCount ?? 0;

  const applied = byState("applied");
  const failed = byState("failed");
  const pending = byState("pending");
  const drifted = byState("drifted");

  return (
    <>
      <PageHeader
        title="Provisioning health"
        description="Which subscribers can connect, and which cannot"
      />

      <StatStrip
        className="mb-4"
        stats={[
                { label: "Working", value: applied, hint: "Set up on the network", tone: applied > 0 ? "good" : "neutral" },
                { label: "Failed", value: failed, hint: "A subscriber cannot connect", tone: failed > 0 ? "bad" : "good" },
                { label: "Waiting", value: pending, hint: "Not yet pushed to the router", tone: pending > 0 ? "warn" : "good" },
                { label: "Out of step", value: drifted, hint: "The router and the platform disagree", tone: drifted > 0 ? "warn" : "good" },
        ]}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Distribution" description="Every provisioned subscriber">
          <MixStrip
            data={states.map((entry) => ({
              label: PROVISION_LABELS[entry.state] ?? entry.state,
              value: entry.itemCount,
              color: STATE_COLOURS[entry.state] ?? "#8A97A6",
            }))}
          />
        </Card>

        <Card
          className="lg:col-span-2"
          title="Needs attention"
          description="Setups that failed or have not landed"
        >
          {issues.length === 0 ? (
            <EmptyState message="Every provisioned subscriber is in step with the platform." />
          ) : (
            <Table headers={["Customer", "Plan", "State", "Attempts", "Last error"]}>
              {issues.map((issue) => (
                <tr key={issue.id}>
                  <td className="px-3 py-2 text-zinc-300">
                    {issue.customerName}
                    <div className="font-mono text-[10px] text-zinc-500">
                      {issue.accountNumber}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-400">{issue.planName}</td>
                  <td className="px-3 py-2">
                    <Badge value={issue.state} />
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                    {issue.attempts}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-zinc-500">
                    {issue.lastError ?? "—"}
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
