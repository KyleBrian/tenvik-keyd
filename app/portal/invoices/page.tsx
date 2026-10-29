import { Card, Table, Badge, PageHeader } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";

/**
 * The customer's invoices.
 *
 * Only this customer's invoices. The query is scoped by the customer id
 * from the session, and there is no way to ask for another one's.
 */
export default async function PortalInvoicesPage() {
  const session = await requirePortalSession();

  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  const invoices = overview?.invoices ?? [];

  return (
    <>
      <PageHeader
        title="Invoices"
        description="Every invoice we have raised on your account"
      />

      <Card>
        <Table
          headers={["Invoice", "Issued", "Due", "Subtotal", "VAT", "Total", "Status"]}
          empty="No invoices yet."
        >
          {invoices.map((invoice) => (
            <tr key={invoice.id}>
              <td className="px-3 py-2 font-mono text-ink">
                {invoice.number}
              </td>
              <td className="px-3 py-2 text-ink-muted">
                {invoice.issuedAt.toISOString().slice(0, 10)}
              </td>
              <td className="px-3 py-2 text-ink-muted">
                {invoice.dueAt.toISOString().slice(0, 10)}
              </td>
              <td className="px-3 py-2 font-mono text-ink">
                {formatMoney(invoice.subtotalMinor)}
              </td>
              <td className="px-3 py-2 font-mono text-ink">
                {formatMoney(invoice.vatMinor)}
              </td>
              <td className="px-3 py-2 font-mono text-ink">
                {formatMoney(invoice.totalMinor)}
              </td>
              <td className="px-3 py-2">
                <Badge value={invoice.status} />
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
