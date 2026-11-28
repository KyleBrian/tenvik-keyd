import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState } from "@/components/ui";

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

  const outstanding = invoices
    .filter((i) => i.status !== "paid" && i.status !== "void")
    .reduce((s, i) => s + i.totalMinor, 0n);

  return (
    <>
      <PageHeader
        title="Invoices"
        description="Bills raised against subscriptions"
        action={
          <div className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm">
            <span className="text-zinc-500">Outstanding </span>
            <span className="font-mono text-amber-500">
              {formatMoney(outstanding)}
            </span>
          </div>
        }
      />

      <Card>
        {invoices.length === 0 ? (
          <EmptyState message="No invoices raised yet. Invoices are generated per subscription period." />
        ) : (
          <Table headers={["Number", "Customer", "Issued", "Due", "Status", "Total"]}>
            {invoices.map((i) => {
              const overdue =
                i.status !== "paid" &&
                i.status !== "void" &&
                i.dueAt < new Date();
              return (
                <tr key={i.id}>
                  <td className="px-3 py-2 font-mono text-zinc-200">{i.number}</td>
                  <td className="px-3 py-2 text-zinc-300">
                    {i.customer.fullName}
                    <div className="font-mono text-[10px] text-zinc-500">
                      {i.customer.accountNumber}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-500">
                    {i.issuedAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-500">
                    {i.dueAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-3 py-2">
                    <Badge value={overdue ? "overdue" : i.status}>
                      {overdue ? "overdue" : i.status}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-200">
                    {formatMoney(i.totalMinor)}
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
