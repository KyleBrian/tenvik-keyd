import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listPayments } from "@/lib/data";
import {
  paymentReconciliation,
  RECONCILE_LABELS,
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

  // A mismatch is an operational exception, not a settled payment.
  const exceptions = reconcile.filter(
    (bucket) =>
      bucket.bucket === "event_without_intent" ||
      bucket.bucket === "intent_without_event",
  );
  const exceptionCount = exceptions.reduce((sum, bucket) => sum + bucket.itemCount, 0);
  const exceptionValue = exceptions.reduce((sum, bucket) => sum + bucket.amountMinor, 0n);
  const settled = payments.filter((payment) => payment.status === "success");
  const awaiting = payments.filter(
    (payment) => payment.status === "initiated" || payment.status === "pending",
  );
  const awaitingValue = awaiting.reduce((sum, payment) => sum + payment.amountMinor, 0n);
  const reversed = payments.filter((payment) => payment.status === "reversed").length;
  const unknown = payments.filter((payment) => payment.status === "unknown").length;

  return (
    <>
      <PageHeader
        eyebrow="Revenue operations"
        title="Payments"
        description="M-Pesa attempts, confirmed receipts and the reconciliation exceptions that need an operator's attention."
        action={
          <Link
            href="/dashboard/invoices"
            className="inline-flex items-center rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-emerald-400/50 hover:text-emerald-300"
          >
            Invoice register <span aria-hidden className="ml-2">↗</span>
          </Link>
        }
      />

      <StatStrip
        className="mb-7"
        stats={[
          { label: "Reconciliation exceptions", value: exceptionCount, hint: formatMoney(exceptionValue), tone: exceptionCount > 0 ? "bad" : "good" },
          { label: "Settled", value: settled.length, hint: "Confirmed successful payments", tone: "good" },
          { label: "Awaiting confirmation", value: awaiting.length, hint: formatMoney(awaitingValue), tone: awaiting.length > 0 ? "warn" : "neutral" },
          { label: "Reversed / unknown", value: reversed + unknown, hint: `${reversed} reversed · ${unknown} unknown`, tone: reversed + unknown > 0 ? "bad" : "neutral" },
        ]}
      />

      <div className="mb-8 grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(320px,.85fr)]">
        <Card
          title="Reconciliation"
          description="Database reconciliation buckets, grouped by the relationship between payment attempts, callbacks and ledger settlement."
          tone={exceptionCount > 0 ? "attention" : "plain"}
        >
          {reconcile.length === 0 ? (
            <EmptyState message="No reconciliation buckets were returned. This is not treated as proof that the payment channel is healthy." />
          ) : (
            <div className="divide-y divide-zinc-800/70">
              {reconcile.map((bucket) => {
                const isException =
                  bucket.bucket === "event_without_intent" ||
                  bucket.bucket === "intent_without_event";
                return (
                  <div key={bucket.bucket} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-200">
                        {RECONCILE_LABELS[bucket.bucket] ?? bucket.bucket}
                      </div>
                      <div className="mt-1 text-xs text-zinc-500">
                        {bucket.itemCount} {bucket.itemCount === 1 ? "record" : "records"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`font-mono text-sm tabular ${isException ? "text-rose-300" : "text-zinc-200"}`}>
                        {formatMoney(bucket.amountMinor)}
                      </div>
                      {isException && (
                        <div className="mt-1 text-[10px] font-medium uppercase tracking-wider text-rose-400">
                          Needs investigation
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card title="How settlement is recognised" description="A successful STK response alone is not the final accounting record.">
          <ol className="space-y-4 py-1">
            {[
              ["01", "Payment attempt", "The customer initiates a payment and the platform records the intent."],
              ["02", "Provider callback", "The callback is matched to the attempt and its unique receipt reference."],
              ["03", "Ledger settlement", "The payment event and matching ledger entries confirm the money movement."],
            ].map(([number, title, detail]) => (
              <li key={number} className="flex gap-3">
                <span className="font-mono text-xs text-emerald-400">{number}</span>
                <div>
                  <div className="text-sm font-medium text-zinc-200">{title}</div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-500">{detail}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-4 border-t border-zinc-800 pt-3 text-xs leading-relaxed text-zinc-500">
            Pending or unknown records are never silently promoted to paid. Investigate mismatches against the provider and ledger before taking corrective action.
          </p>
        </Card>
      </div>

      <Card
        title="Payment activity"
        description="Latest payment attempts returned by the tenant-scoped payment query."
      >
        {payments.length === 0 ? (
          <EmptyState message="No payment attempts have been recorded yet. The register will populate from real customer payment activity." />
        ) : (
          <Table headers={["Customer", "Amount", "Status", "Receipt reference", "Created", "Settled"]}>
            {payments.map((payment) => (
              <tr key={payment.id}>
                <td className="px-3 py-3 text-zinc-300">
                  <div className="font-medium">{payment.customer?.fullName ?? "Unmatched customer"}</div>
                  <div className="mt-1 font-mono text-[10px] text-zinc-500">
                    {payment.customer?.accountNumber ?? "No account linked"}
                  </div>
                </td>
                <td className="px-3 py-3 font-mono text-xs text-zinc-200">
                  {formatMoney(payment.amountMinor)}
                </td>
                <td className="px-3 py-3">
                  <Badge value={payment.status} />
                </td>
                <td className="px-3 py-3 font-mono text-xs text-zinc-500">
                  {payment.mpesaReceiptNumber ?? "Not received"}
                </td>
                <td className="px-3 py-3 font-mono text-xs text-zinc-500">
                  {payment.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                </td>
                <td className="px-3 py-3 font-mono text-xs text-zinc-500">
                  {payment.settledAt
                    ? payment.settledAt.toISOString().slice(0, 16).replace("T", " ")
                    : "—"}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
