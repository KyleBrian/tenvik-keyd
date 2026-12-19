import { requireStaff } from "@/lib/auth";
import { listPayments, listSubscriptions } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { CollectPayment } from "@/components/collect-payment";
import {
  paymentReconciliation,
  RECONCILE_LABELS,
} from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState, StatStrip } from "@/components/ui";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";

export async function PaymentsSection() {
  const session = await requireStaff("/dashboard/payments");
  const loaded = await loadTogether([
    listPayments(session),
    paymentReconciliation(session.tenantId),
    listSubscriptions(session),
    withTenant(session.tenantId, (tx) =>
      tx.tenant.findFirst({
        where: { id: session.tenantId },
        select: {
          mpesaConsumerKey: true,
          mpesaConsumerSecret: true,
          mpesaShortCode: true,
          mpesaPasskey: true,
        },
      }),
    ),
  ] as const);

  if (!loaded.ok) {
    return (
      <>
        <PageHeader
          title="Payments"
          description="Record money received, request M-Pesa payments and reconcile every transaction."

        />
        <PanelProblem label="Payments" />
      </>
    );
  }

  const [payments, reconcile, subscriptions, tenant] = loaded.value;
  const customers = subscriptions
    .filter(
      (subscription) =>
        subscription.plan &&
        subscription.status !== "cancelled" &&
        subscription.status !== "churned",
    )
    .map((subscription) => ({
      subscriptionId: subscription.id,
      customerName: subscription.customer.fullName,
      accountNumber: subscription.customer.accountNumber,
      planName: subscription.plan!.name,
      amountMinor: subscription.plan!.priceMinor.toString(),
      phone: subscription.customer.phone,
    }));
  const mpesaReady = Boolean(
    tenant?.mpesaConsumerKey &&
      tenant.mpesaConsumerSecret &&
      tenant.mpesaShortCode &&
      tenant.mpesaPasskey,
  );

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
          title="Payments"
          description="Collections, M-Pesa confirmations and reconciliation exceptions."
          action={
            <Link
              href="/dashboard/payments/collect"
              className="rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-emerald-600"
            >
              Take a payment
            </Link>
          }
        />

      <div className="mb-8">
        <CollectPayment customers={customers} initialMode="record" mpesaReady={mpesaReady} />
      </div>

      <StatStrip
        className="mb-7"
        stats={[
          { label: "Reconciliation exceptions", value: exceptionCount, hint: formatMoney(exceptionValue), tone: exceptionCount > 0 ? "bad" : "good" },
          { label: "Settled", value: settled.length, hint: "confirmed", tone: "good" },
          { label: "Awaiting confirmation", value: awaiting.length, hint: formatMoney(awaitingValue), tone: awaiting.length > 0 ? "warn" : "neutral" },
          { label: "Reversed / unknown", value: reversed + unknown, hint: `${reversed} reversed · ${unknown} unknown`, tone: reversed + unknown > 0 ? "bad" : "neutral" },
        ]}
      />

      <div className="mb-8 grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(320px,.85fr)]">
        <Card
          title="Reconciliation"
          description="Attempts against callbacks and ledger settlement."
          tone={exceptionCount > 0 ? "attention" : "plain"}
        >
          {reconcile.length === 0 ? (
            <EmptyState message="No reconciliation buckets yet." />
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
                        <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-rose-400">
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

        <Card title="Payment states" description="Where this view's records currently sit.">
          <div className="divide-y divide-zinc-800/70">
            {[
              { label: "Settled", count: settled.length, tone: "good" as const },
              { label: "Awaiting confirmation", count: awaiting.length, tone: "warn" as const },
              { label: "Reversed", count: reversed, tone: "bad" as const },
              { label: "Unknown", count: unknown, tone: "bad" as const },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-3 py-2.5">
                <span className="text-sm text-zinc-300">{row.label}</span>
                <span
                  className={`font-mono text-sm tabular ${
                    row.count === 0
                      ? "text-zinc-500"
                      : row.tone === "good"
                        ? "text-emerald-300"
                        : row.tone === "warn"
                          ? "text-amber-300"
                          : "text-rose-300"
                  }`}
                >
                  {row.count}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card
        title="Payment activity"
        description="Latest attempts."
      >
        {payments.length === 0 ? (
          <EmptyState message="No payments yet." />
        ) : (
          <Table headers={["Customer", "Amount", "Status", "Receipt reference", "Created", "Settled"]}>
            {payments.map((payment) => (
              <tr key={payment.id}>
                <td className="px-3 py-2.5 text-zinc-300">
                  <div className="font-medium">{payment.customer?.fullName ?? "Unmatched customer"}</div>
                  <div className="mt-1 font-mono text-[11px] text-zinc-500">
                    {payment.customer?.accountNumber ?? "No account linked"}
                  </div>
                </td>
                <td className="px-3 py-2.5 font-mono text-xs text-zinc-200">
                  {formatMoney(payment.amountMinor)}
                </td>
                <td className="px-3 py-2.5">
                  <Badge value={payment.status} />
                </td>
                <td className="px-3 py-2.5 font-mono text-xs text-zinc-500">
                  {payment.mpesaReceiptNumber ?? "Not received"}
                </td>
                <td className="px-3 py-2.5 font-mono text-xs text-zinc-500">
                  {payment.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                </td>
                <td className="px-3 py-2.5 font-mono text-xs text-zinc-500">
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
