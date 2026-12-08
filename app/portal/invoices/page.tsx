import { Card, Table, Badge, PageHeader } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";
import { receiptToken } from "@/lib/portal/receipt";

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
          headers={["Invoice", "Issued", "Due", "Total", "Paid", "Remaining", "Status", "Receipt"]}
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
                {formatMoney(invoice.totalMinor)}
              </td>
              <td className="px-3 py-2 font-mono text-ink-muted">
                {formatMoney(invoice.amountPaidMinor)}
              </td>
              <td className="px-3 py-2 font-mono text-ink">
                {formatMoney(invoice.totalMinor > invoice.amountPaidMinor ? invoice.totalMinor - invoice.amountPaidMinor : 0n)}
              </td>
              <td className="px-3 py-2">
                <Badge value={invoice.status} />
              </td>
              <td className="px-3 py-2">
                {/*
                  A receipt is the thing a subscriber wants to KEEP, so
                  the link opens a printable document rather than a
                  download. The token is signed, so the link is safe to
                  put in an email — it expires, and it cannot be used to
                  read somebody else's invoice.
                */}
                <a
                  href={`/api/portal/receipt?invoice=${encodeURIComponent(
                    invoice.id,
                  )}&token=${encodeURIComponent(
                    receiptToken(
                      invoice.id,
                      session.tenantId,
                      Date.now() + 30 * 24 * 60 * 60 * 1000,
                    ),
                  )}`}
                  className="text-xs text-viridian underline underline-offset-2 hover:text-viridian-dark"
                >
                  Receipt
                </a>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
