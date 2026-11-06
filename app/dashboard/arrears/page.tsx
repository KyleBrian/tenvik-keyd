import { requireStaff } from "@/lib/auth";
import {
  invoiceAgeing,
  overdueInvoices,
  AGEING_LABELS,
  AGEING_ORDER,
} from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { Card, Kpi, Table, Badge, PageHeader, EmptyState } from "@/components/ui";
import { BarChart } from "@/components/charts";

export const dynamic = "force-dynamic";

/**
 * Arrears.
 *
 * "KES 400,000 is overdue" is not something an operator can act on.
 * "KES 120,000 is between 31 and 60 days old" is, so the buckets are the
 * headline and the invoices underneath are the detail.
 */
export default async function ArrearsPage() {
  const session = await requireStaff("/dashboard/arrears");
  const [buckets, invoices] = await Promise.all([
    invoiceAgeing(session.tenantId),
    overdueInvoices(session.tenantId),
  ]);

  const ordered = AGEING_ORDER.map((code) => {
    const found = buckets.find((bucket) => bucket.bucket === code);
    return (
      found ?? { bucket: code, invoiceCount: 0, amountMinor: 0n, oldestDays: 0 }
    );
  });

  const overdue = ordered.filter((bucket) => bucket.bucket !== "not_due");
  const totalOverdue = overdue.reduce((sum, b) => sum + b.amountMinor, 0n);
  const oldest = Math.max(0, ...overdue.map((b) => b.oldestDays));

  return (
    <>
      <PageHeader
        title="Arrears"
        description="What is owed, and how old it is"
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Overdue"
          value={formatMoney(totalOverdue)}
          tone={totalOverdue > 0n ? "bad" : "good"}
          hint={`${invoices.length} invoices listed`}
        />
        <Kpi
          label="Oldest debt"
          value={`${oldest} days`}
          tone={oldest > 90 ? "bad" : oldest > 0 ? "warn" : "good"}
        />
        <Kpi
          label="1 to 30 days"
          value={formatMoney(ordered[1]!.amountMinor)}
          tone={ordered[1]!.amountMinor > 0n ? "warn" : "good"}
          hint="Still recoverable by a reminder"
        />
        <Kpi
          label="Over 90 days"
          value={formatMoney(ordered[4]!.amountMinor)}
          tone={ordered[4]!.amountMinor > 0n ? "bad" : "good"}
          hint="Usually a write-off decision"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Ageing" description="How long the money has been late">
          {totalOverdue === 0n ? (
            <EmptyState message="Nothing is late. The buckets below will fill up as invoices go past their due date." />
          ) : (
            <BarChart
              data={overdue.map((bucket) => ({
                label: AGEING_LABELS[bucket.bucket] ?? bucket.bucket,
                value: Number(bucket.amountMinor / 100n),
              }))}
              formatValue={(v) => `KES ${v.toLocaleString("en-KE")}`}
            />
          )}
        </Card>

        <Card title="Buckets" description="The same numbers, counted">
          <Table headers={["Bucket", "Invoices", "Amount"]}>
            {ordered.map((bucket) => (
              <tr key={bucket.bucket}>
                <td className="px-3 py-2 text-zinc-300">
                  {AGEING_LABELS[bucket.bucket] ?? bucket.bucket}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                  {bucket.invoiceCount}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-200 tabular">
                  {formatMoney(bucket.amountMinor)}
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>

      <div className="mt-4">
        <Card
          title="Oldest first"
          description="The invoices behind the total"
        >
          {invoices.length === 0 ? (
            <EmptyState message="Nothing is overdue. Every invoice raised has been paid." />
          ) : (
            <Table headers={["Invoice", "Customer", "Amount", "Days late", "Last step"]}>
              {invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {invoice.number}
                  </td>
                  <td className="px-3 py-2 text-zinc-300">
                    {invoice.customerName}
                    <div className="font-mono text-[10px] text-zinc-500">
                      {invoice.accountNumber}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-200 tabular">
                    {formatMoney(invoice.totalMinor)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                    {invoice.daysLate}
                  </td>
                  <td className="px-3 py-2">
                    {invoice.lastDunning ? (
                      <Badge value={invoice.lastDunning} />
                    ) : (
                      <span className="text-xs text-zinc-500">Nothing sent</span>
                    )}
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
