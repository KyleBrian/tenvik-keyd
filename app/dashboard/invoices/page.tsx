import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState, StatStrip } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function InvoicesPage() {
  const session = await requireStaff("/dashboard/invoices");
  const invoices = await withTenant(session.tenantId, (tx) =>
    tx.invoice.findMany({
      orderBy: { issuedAt: "desc" },
      take: 100,
      include: { customer: true },
    }),
  );

  // Outstanding is the unpaid remainder, not the original invoice total.
  // Part-paid invoices must not be presented as if the customer paid nothing.
  const outstandingFor = (invoice: (typeof invoices)[number]) => {
    const remaining = invoice.totalMinor - invoice.amountPaidMinor;
    return remaining > 0n ? remaining : 0n;
  };
  const openInvoices = invoices.filter((invoice) =>
    invoice.status !== "paid" && invoice.status !== "void",
  );
  const overdueInvoices = openInvoices.filter((invoice) => invoice.dueAt < new Date());
  const outstanding = openInvoices.reduce((sum, invoice) => sum + outstandingFor(invoice), 0n);
  const overdue = overdueInvoices.reduce((sum, invoice) => sum + outstandingFor(invoice), 0n);
  const paid = invoices
    .filter((invoice) => invoice.status === "paid")
    .reduce((sum, invoice) => sum + invoice.totalMinor, 0n);

  return (
    <>
      <PageHeader
        eyebrow="Revenue operations"
        title="Invoices"
        description="Every bill raised against a customer account, with the remaining balance kept distinct from the original charge."
        action={
          <Link
            href="/dashboard/arrears"
            className="inline-flex items-center rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-emerald-400/50 hover:text-emerald-300"
          >
            Review arrears <span aria-hidden className="ml-2">↗</span>
          </Link>
        }
      />

      <StatStrip
        className="mb-7"
        stats={[
          { label: "Outstanding balance", value: formatMoney(outstanding), hint: `${openInvoices.length} open invoices`, tone: outstanding > 0n ? "warn" : "good" },
          { label: "Past due", value: formatMoney(overdue), hint: `${overdueInvoices.length} overdue invoices`, tone: overdue > 0n ? "bad" : "good" },
          { label: "Collected · listed", value: formatMoney(paid), hint: "Paid invoices in this view", tone: "good" },
          { label: "Invoices listed", value: invoices.length, hint: "Latest 100 issued", tone: "neutral" },
        ]}
      />

      <Card
        title="Invoice register"
        description="Latest 100 invoices, newest first. Amount due reflects payments already applied."
      >
        {invoices.length === 0 ? (
          <EmptyState message="No invoices have been raised yet. Invoices are generated from subscription billing periods; nothing is preloaded here." />
        ) : (
          <Table headers={["Invoice", "Customer", "Issued", "Due", "Status", "Original", "Remaining"]}>
            {invoices.map((invoice) => {
              const isOpen = invoice.status !== "paid" && invoice.status !== "void";
              const isOverdue = isOpen && invoice.dueAt < new Date();
              const remaining = outstandingFor(invoice);
              return (
                <tr key={invoice.id}>
                  <td className="px-3 py-3 font-mono text-xs text-zinc-200">
                    {invoice.number}
                  </td>
                  <td className="px-3 py-3 text-zinc-300">
                    <div className="font-medium">{invoice.customer.fullName}</div>
                    <div className="mt-1 font-mono text-[10px] text-zinc-500">
                      {invoice.customer.accountNumber}
                    </div>
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-zinc-500">
                    {invoice.issuedAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-zinc-500">
                    {invoice.dueAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-3 py-3">
                    <Badge value={isOverdue ? "overdue" : invoice.status}>
                      {isOverdue ? "Overdue" : invoice.status}
                    </Badge>
                    {invoice.amountPaidMinor > 0n && remaining > 0n && (
                      <div className="mt-1 text-[10px] text-emerald-400">Part-paid</div>
                    )}
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-zinc-400">
                    {formatMoney(invoice.totalMinor)}
                  </td>
                  <td className={`px-3 py-3 font-mono text-xs ${remaining > 0n ? "text-amber-300" : "text-zinc-500"}`}>
                    {formatMoney(remaining)}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
