import { Card, Table, Badge, PageHeader } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";

/**
 * Pay an invoice.
 *
 * The invoice id is submitted with the form, but it is not trusted: the API
 * re-reads the invoice scoped to the signed-in customer and uses the
 * invoice's own total as the amount. A customer cannot pay somebody else's
 * invoice, and cannot underpay their own.
 */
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

  const outstanding = (overview?.invoices ?? []).filter(
    (i) => i.status === "open" || i.status === "overdue",
  );

  return (
    <>
      <PageHeader
        title="Pay a bill"
        description="Pay with M-Pesa. You will get a prompt on your phone."
      />

      {params.sent ? (
        <p className="mb-4 rounded-panel border border-emerald-900/60 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-700">
          Check your phone for the M-Pesa prompt
          {params.invoice ? ` for invoice ${params.invoice}` : ""}.
        </p>
      ) : null}

      {params.error ? (
        <p className="mb-4 rounded-panel border border-copper/30 bg-copper-wash px-3 py-2 text-xs text-ink">
          {params.error}
        </p>
      ) : null}

      {!overview?.customer.phone ? (
        <Card title="No phone number on file">
          <p className="text-sm text-ink0">
            We need a phone number on your account to send the M-Pesa prompt.
            Contact your provider to add one.
          </p>
        </Card>
      ) : (
        <Card>
          <Table
            headers={["Invoice", "Due", "Amount", ""]}
            empty="Nothing to pay. Your account is up to date."
          >
            {outstanding.map((invoice) => (
              <tr key={invoice.id}>
                <td className="px-3 py-2 font-mono text-ink">
                  {invoice.number}
                </td>
                <td className="px-3 py-2 text-ink-muted">
                  {invoice.dueAt.toISOString().slice(0, 10)}
                </td>
                <td className="px-3 py-2 font-mono text-ink">
                  {formatMoney(invoice.totalMinor)}
                </td>
                <td className="px-3 py-2 text-right">
                  <form action="/api/portal/pay" method="post">
                    <input type="hidden" name="invoiceId" value={invoice.id} />
                    <button
                      type="submit"
                      className="rounded-panel bg-viridian px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-viridian-dark"
                    >
                      Pay {formatMoney(invoice.totalMinor)}
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {overview && overview.payments.length > 0 ? (
        <div className="mt-4">
          <Card title="Payment history">
            <Table headers={["Date", "Amount", "Status"]} empty="No payments yet.">
              {overview.payments.slice(0, 10).map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 text-ink-muted">
                    {p.createdAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-3 py-2 font-mono text-ink">
                    {formatMoney(p.amountMinor)}
                  </td>
                  <td className="px-3 py-2">
                    <Badge value={p.status} />
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      ) : null}
    </>
  );
}
