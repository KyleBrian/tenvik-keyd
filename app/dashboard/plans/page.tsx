import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { projectPlanToAttributes } from "@/lib/radius/provisioner";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function PlansPage() {
  const session = await requireStaff("/dashboard/plans");
  const plans = await listPlans(session);

  return (
    <>
      <PageHeader
        title="Plans"
        description="Sellable packages and the RADIUS profile each one projects into"
      />

      <Card>
        {plans.length === 0 ? (
          <EmptyState message="No plans defined. A plan without a RADIUS group cannot be provisioned." />
        ) : (
          <Table
            headers={[
              "Plan",
              "Price",
              "Speed down/up",
              "Data cap",
              "RADIUS group",
              "Subscribers",
              "Status",
            ]}
          >
            {plans.map((p) => {
              const attrs = projectPlanToAttributes(
                {
                  downloadKbps: p.downloadKbps,
                  uploadKbps: p.uploadKbps,
                  dataCapBytes: p.dataCapBytes,
                },
                p.radiusVendor as "mikrotik",
              );
              const rate = attrs.find(
                (a) => a.attribute === "Mikrotik-Rate-Limit",
              )?.value;

              return (
                <tr key={p.id}>
                  <td className="px-3 py-2">
                    <div className="text-zinc-200">{p.name}</div>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {p.slug}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {p.priceMinor === 0n ? "Free" : formatMoney(p.priceMinor)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.downloadKbps
                      ? `${(p.downloadKbps / 1000).toFixed(0)}M/${(
                          (p.uploadKbps ?? 0) / 1000
                        ).toFixed(0)}M`
                      : "—"}
                    {rate && (
                      <div className="text-[10px] text-zinc-500">{rate}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.dataCapBytes
                      ? `${Number(p.dataCapBytes / (1024n * 1024n * 1024n))} GB`
                      : "Unlimited"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p.radiusGroup ?? (
                      <span className="text-rose-500">not set</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {p._count.subscriptions}
                  </td>
                  <td className="px-3 py-2">
                    <Badge value={p.isActive ? "active" : "cancelled"}>
                      {p.isActive ? "active" : "disabled"}
                    </Badge>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <p className="mt-3 text-xs text-zinc-500">
        The RADIUS group is the binding contract between a plan and the network.
        A plan without one cannot be provisioned — subscribers on it would
        authenticate but receive no rate limit or data cap.
      </p>
    </>
  );
}
