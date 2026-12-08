import { Card, Table, Badge, PageHeader, Stat } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";

export const dynamic = "force-dynamic";

export default async function PortalPayPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string; invoice?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;
  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  const outstanding = [...(overview?.invoices ?? [])]
    .filter((invoice) => invoice.status === "open" || invoice.status === "overdue")
    .map((invoice) => ({
      ...invoice,
      remainingMinor: invoice.totalMinor > invoice.amountPaidMinor
        ? invoice.totalMinor - invoice.amountPaidMinor
        : 0n,
    }))
    .filter((invoice) => invoice.remainingMinor > 0n)
    .sort((a, b) =>
      a.dueAt.getTime() - b.dueAt.getTime() ||
      a.issuedAt.getTime() - b.issuedAt.getTime(),
    );

  const oldest = outstanding[0] ?? null;

  return (
    <>
      <PageHeader
        title="Pay your bill"
        description="Pay securely with M-Pesa. A prompt will be sent to the phone number on your account."
      />

      {params.sent ? (
        <p className="mb-5 rounded-xl border border-emerald-600/20 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          M-Pesa request sent{params.invoice ? ` for invoice ${params.invoice}` : ""}. Check your phone and approve the prompt.
        </p>
      ) : null}

      {params.error ? (
        <p className="mb-5 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-sm text-ink">
          {params.error}
        </p>
      ) : null}

      {!overview?.customer.phone ? (
        <Card title="Phone number required">
          <p className="text-sm leading-relaxed text-ink-muted">
            We need the phone number on your account to send an M-Pesa prompt. Contact your provider to update it.
          </p>
        </Card>
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-2">
            <Stat
              label="Account balance due"
              value={formatMoney(overview?.balance.dueMinor ?? 0n)}
              tone={(overview?.balance.dueMinor ?? 0n) > 0n ? "warn" : "good"}
              hint="Settled payments are reflected after allocation."
            />
            <Stat
              label="Outstanding invoices"
              value={outstanding.length}
              hint="Payments are allocated oldest due first."
            />
          </div>

          <Card
            title="Next invoice to settle"
            description="Tenvik applies account payments to the oldest outstanding invoice first, so the payment and your statement stay in the same order."
          >
            {oldest ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-mono text-xs text-ink-faint">{oldest.number}</div>
                    <div className="mt-1 text-lg font-semibold text-ink">{formatMoney(oldest.remainingMinor)}</div>
                    <div className="mt-1 text-xs text-ink-muted">
                      Due {oldest.dueAt.toISOString().slice(0, 10)}
                      {oldest.amountPaidMinor > 0n ? " · Part-paid" : ""}
                    </div>
                  </div>
                  <Badge value={oldest.status} />
                </div>
                <form action="/api/portal/pay" method="post">
                  <input type="hidden" name="invoiceId" value={oldest.id} />
                  <button
                    type="submit"
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-viridian px-5 text-sm font-semibold text-white transition hover:bg-viridian-dark sm:w-auto"
                  >
                    Pay {formatMoney(oldest.remainingMinor)} with M-Pesa
                  </button>
                </form>
                {outstanding.length > 1 ? (
                  <p className="border-t border-hair pt-3 text-xs leading-relaxed text-ink-muted">
                    {outstanding.length - 1} newer outstanding invoice{outstanding.length === 2 ? "" : "s"} will be available after this one is settled.
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="py-3 text-sm leading-relaxed text-ink-muted">
                There is nothing outstanding on your invoices. Your account is up to date.
              </p>
            )}
          </Card>
        </>
      )}

      {overview && overview.payments.length > 0 ? (
        <div className="mt-6">
          <Card title="Payment history" description="Recent payment attempts and their recorded status.">
            <Table headers={["Date", "Amount", "Status", "Receipt"]}>
              {overview.payments.slice(0, 10).map((payment) => (
                <tr key={payment.id}>
                  <td className="px-3 py-3 text-xs text-ink-muted">{payment.createdAt.toISOString().slice(0, 10)}</td>
                  <td className="px-3 py-3 font-mono text-sm text-ink">{formatMoney(payment.amountMinor)}</td>
                  <td className="px-3 py-3"><Badge value={payment.status} /></td>
                  <td className="px-3 py-3 font-mono text-xs text-ink-muted">{payment.mpesaReceiptNumber ?? "—"}</td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      ) : null}
    </>
  );
}
