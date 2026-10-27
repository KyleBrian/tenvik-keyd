import { Card, Stat, Table, Badge, PageHeader } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview, formatBytes } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";

/**
 * The customer's overview.
 *
 * Everything here comes from the session's customer id. There is no
 * parameter, no query string and no link that could point the page at
 * another account.
 */
export default async function PortalOverviewPage() {
  const session = await requirePortalSession();

  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  if (!overview) {
    return (
      <Card title="Account not found">
        <p className="text-sm text-zinc-500">
          This account is no longer available. Please contact your provider.
        </p>
      </Card>
    );
  }

  const { customer, balance, invoices, subscriptions, usage, payments } =
    overview;

  const subscription = subscriptions[0];
  const latestInvoice = invoices[0];
  const recentUsage = usage[0];

  return (
    <>
      <PageHeader
        title={`Hello, ${customer.fullName}`}
        description={`Account ${customer.accountNumber}`}
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat
          label="Amount due"
          value={formatMoney(balance.dueMinor)}
          tone={balance.dueMinor > 0n ? "warn" : "good"}
          hint={
            balance.dueMinor > 0n
              ? "Pay from the Pay tab"
              : "Nothing outstanding"
          }
        />
        <Stat
          label="Credit on account"
          value={formatMoney(balance.creditMinor)}
          tone="good"
          hint={
            balance.creditMinor > 0n
              ? "Carried forward to your next bill"
              : "No credit"
          }
        />
        <Stat
          label="Plan"
          value={subscription ? subscription.plan.name : "No plan"}
          hint={
            subscription
              ? subscription.isTrial
                ? "Trial"
                : formatMoney(subscription.plan.priceMinor) + " / month"
              : "—"
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Latest invoice"
          description={latestInvoice ? latestInvoice.number : undefined}
        >
          {latestInvoice ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Status</span>
                <Badge value={latestInvoice.status} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Issued</span>
                <span className="text-zinc-300">
                  {latestInvoice.issuedAt.toISOString().slice(0, 10)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Due</span>
                <span className="text-zinc-300">
                  {latestInvoice.dueAt.toISOString().slice(0, 10)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-zinc-800 pt-2">
                <span className="text-zinc-500">Total</span>
                <span className="font-mono text-zinc-100">
                  {formatMoney(latestInvoice.totalMinor)}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No invoices yet.</p>
          )}
        </Card>

        <Card title="This period">
          {subscription ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Status</span>
                <Badge value={subscription.status} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Period</span>
                <span className="text-zinc-300">
                  {subscription.currentPeriodStart.toISOString().slice(0, 10)}
                  {" → "}
                  {subscription.currentPeriodEnd.toISOString().slice(0, 10)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Data used</span>
                <span className="font-mono text-zinc-300">
                  {recentUsage
                    ? formatBytes(
                        recentUsage.inputOctets + recentUsage.outputOctets,
                      )
                    : "0 B"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Auto-renew</span>
                <span className="text-zinc-300">
                  {subscription.autoRenew ? "On" : "Off"}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No active subscription.</p>
          )}
        </Card>
      </div>

      <div className="mt-4">
        <Card title="Recent payments">
          <Table
            headers={["Date", "Amount", "Status", "Receipt"]}
            empty="No payments recorded yet."
          >
            {payments.slice(0, 5).map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2 text-zinc-400">
                  {p.createdAt.toISOString().slice(0, 10)}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-100">
                  {formatMoney(p.amountMinor)}
                </td>
                <td className="px-3 py-2">
                  <Badge value={p.status} />
                </td>
                <td className="px-3 py-2 font-mono text-xs text-zinc-500">
                  {p.mpesaReceiptNumber ?? "—"}
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
