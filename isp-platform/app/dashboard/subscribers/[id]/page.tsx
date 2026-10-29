import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { getSubscriber } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { listPlans } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { trialDaysRemaining } from "@/lib/billing/trial";
import { projectPlanToAttributes } from "@/lib/radius/provisioner";
import { Card, Table, Badge, PageHeader, Button, Select } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SubscriberDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requireStaff(`/dashboard/subscribers/${id}`);
  const [sub, plans] = await Promise.all([
    getSubscriber(session, id),
    listPlans(session),
  ]);

  if (!sub) notFound();

  const payments = await withTenant(session.tenantId, (tx) =>
    tx.paymentIntent.findMany({
      where: { customerId: sub.customerId },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  );

  const attrs = projectPlanToAttributes(
    {
      downloadKbps: sub.plan.downloadKbps,
      uploadKbps: sub.plan.uploadKbps,
      dataCapBytes: sub.plan.dataCapBytes,
    },
    sub.plan.radiusVendor as "mikrotik",
  );

  const trialDays = sub.trialEndsAt ? trialDaysRemaining(sub.trialEndsAt) : null;

  return (
    <>
      <PageHeader
        title={sub.customer.fullName}
        description={`${sub.customer.accountNumber} · RADIUS user ${sub.radiusUsername}`}
        action={
          <Link
            href="/dashboard/subscribers"
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-700"
          >
            Back to list
          </Link>
        }
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card title="Status">
          <dl className="space-y-2 text-sm">
            <Row label="State" value={<Badge value={sub.isTrial ? "trial" : sub.status} />} />
            <Row label="Plan" value={sub.plan.name} />
            <Row
              label="Price"
              value={sub.plan.priceMinor === 0n ? "Free" : formatMoney(sub.plan.priceMinor)}
            />
            <Row
              label="Period"
              value={`${sub.currentPeriodStart.toISOString().slice(0, 10)} → ${sub.currentPeriodEnd.toISOString().slice(0, 10)}`}
            />
            {trialDays !== null && (
              <Row
                label="Trial ends"
                value={`${sub.trialEndsAt!.toISOString().slice(0, 10)} (${trialDays < 0 ? "ended" : `${trialDays}d left`})`}
              />
            )}
            <Row label="Auto-renew" value={sub.autoRenew ? "yes" : "no"} />
          </dl>
        </Card>

        <Card title="Contact">
          <dl className="space-y-2 text-sm">
            <Row label="Phone" value={sub.customer.phone ?? "—"} />
            <Row label="Email" value={sub.customer.email ?? "—"} />
            <Row label="Location" value={sub.customer.location ?? "—"} />
            <Row label="KRA PIN" value={sub.customer.kraPin ?? "not set"} />
          </dl>
        </Card>

        <Card
          title="RADIUS projection"
          description="What the network will be told"
        >
          <Table headers={["Attribute", "Value"]}>
            {attrs.map((a) => (
              <tr key={a.attribute}>
                <td className="px-3 py-2 font-mono text-[11px] text-zinc-400">
                  {a.attribute}
                </td>
                <td className="px-3 py-2 font-mono text-[11px] text-emerald-400">
                  {a.value}
                </td>
              </tr>
            ))}
            <tr>
              <td className="px-3 py-2 font-mono text-[11px] text-zinc-400">
                Session-Timeout
              </td>
              <td className="px-3 py-2 font-mono text-[11px] text-zinc-500">
                per plan
              </td>
            </tr>
          </Table>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Change plan" description="Prorated immediately or at period end">
          <form method="post" action={`/api/subscriptions/${sub.id}/plan`} className="space-y-4">
            <Select
              label="New plan"
              name="planId"
              required
              defaultValue={sub.planId}
              options={plans.map((p) => ({
                value: p.id,
                label: `${p.name} — KSh ${Number(p.priceMinor / 100n).toLocaleString("en-KE")}`,
              }))}
            />
            <Select
              label="When"
              name="strategy"
              defaultValue="period_end"
              options={[
                { value: "period_end", label: "At period end (no proration)" },
                { value: "immediate", label: "Immediately (prorated)" },
              ]}
            />
            <Button type="submit" variant="secondary">
              Apply change
            </Button>
          </form>
          <p className="mt-3 text-xs text-zinc-600">
            Prorated downgrades generate most billing disputes. Scheduling the
            change for period end avoids the arithmetic entirely and is the
            recommended default.
          </p>
        </Card>

        <Card title="Recent payments">
          {payments.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-600">
              No payment attempts yet.
            </p>
          ) : (
            <Table headers={["Amount", "Status", "Receipt", "Date"]}>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 font-mono text-zinc-200">
                    {formatMoney(p.amountMinor)}
                  </td>
                  <td className="px-3 py-2">
                    <Badge value={p.status} />
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-500">
                    {p.mpesaReceiptNumber ?? "—"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-500">
                    {p.createdAt.toISOString().slice(0, 10)}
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

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className="truncate font-mono text-zinc-200">{value}</dd>
    </div>
  );
}
