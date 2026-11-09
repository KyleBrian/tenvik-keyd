import { requireStaff } from "@/lib/auth";
import { listPayments } from "@/lib/data";
import {
  paymentReconciliation,
} from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState, StatStrip } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function PaymentsPage() {
  const session = await requireStaff("/dashboard/payments");
  const [payments, reconcile] = await Promise.all([
    listPayments(session),
    paymentReconciliation(session.tenantId),
  ]);

  // Money that cannot be explained to a customer who says they paid.
  const unexplained = reconcile
    .filter(
      (bucket) =>
        bucket.bucket === "event_without_intent" ||
        bucket.bucket === "intent_without_event",
    )
    .reduce((sum, bucket) => sum + bucket.itemCount, 0);

  const settled = payments.filter((p) => p.status === "success");
  const stuck = payments.filter(
    (p) => p.status === "initiated" || p.status === "pending",
  );
  const unsettledValue = stuck.reduce((s, p) => s + p.amountMinor, 0n);

  return (
    <>
      <PageHeader
        title="Payments"
        description="M-Pesa transactions and their reconciliation state"
      />

      <StatStrip
        className="mb-4"
        stats={[
                { label: "Unexplained", value: unexplained, hint: "Payments and callbacks that do not agree", tone: unexplained > 0 ? "bad" : "good" },
                { label: "Settled", value: settled.length, tone: "good" },
                { label: "Awaiting confirmation", value: stuck.length, hint: formatMoney(unsettledValue), tone: stuck.length > 0 ? "warn" : "neutral" },
                { label: "Reversed", value: payments.filter((p) => p.status === "reversed").length, tone: "bad" },
                { label: "Unknown", value: payments.filter((p) => p.status === "unknown").length, tone: "bad" },
        ]}
      />

      <Card>
        {payments.length === 0 ? (
          <EmptyState message="No payment attempts recorded yet." />
        ) : (
          <Table
            headers={["Customer", "Amount", "Status", "Receipt", "Created", "Settled"]}
          >
            {payments.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2 text-zinc-300">
                  {p.customer?.fullName ?? "—"}
                  <div className="font-mono text-[10px] text-zinc-500">
                    {p.customer?.accountNumber}
                  </div>
                </td>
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
                  {p.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {p.settledAt
                    ? p.settledAt.toISOString().slice(0, 16).replace("T", " ")
                    : "—"}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <p className="mt-3 text-xs text-zinc-500">
        A payment is settled only when a payment event exists under a unique
        receipt reference with matching ledger entries. An open status here
        means no callback and no query result has confirmed it yet.
      </p>
    </>
  );
}
