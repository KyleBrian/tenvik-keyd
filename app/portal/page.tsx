import Link from "next/link";
import { Card, Stat, Table, Badge, PageHeader } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview, formatBytes } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";

export const dynamic = "force-dynamic";

export default async function PortalOverviewPage() {
  const session = await requirePortalSession();
  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  if (!overview) {
    return (
      <Card title="Account unavailable">
        <p className="text-sm leading-relaxed text-ink-muted">
          This account is no longer available. Please contact your provider so they can check it.
        </p>
      </Card>
    );
  }

  const { customer, balance, invoices, subscriptions, usage, payments } = overview;
  const subscription = subscriptions[0];
  const latestInvoice = invoices[0];
  const recentUsage = usage[0];
  const usedBytes = recentUsage
    ? recentUsage.inputOctets + recentUsage.outputOctets
    : 0n;

  return (
    <>
      <PageHeader
        title={`Welcome back, ${customer.fullName.split(" ")[0] || customer.fullName}`}
        description={`Your connection and account summary · ${customer.accountNumber}`}
        action={
          balance.dueMinor > 0n ? (
            <Link href="/portal/pay" className="inline-flex min-h-10 items-center justify-center rounded-lg bg-viridian px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-viridian-dark">
              Pay balance
            </Link>
          ) : (
            <span className="inline-flex min-h-10 items-center rounded-lg border border-emerald-600/20 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700">
              Account up to date
            </span>
          )
        }
      />

      <div className="mb-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Stat
          label="Amount due"
          value={formatMoney(balance.dueMinor)}
          tone={balance.dueMinor > 0n ? "warn" : "good"}
          hint={balance.dueMinor > 0n ? "Outstanding on your account" : "Nothing to pay right now"}
        />
        <Stat
          label="Account credit"
          value={formatMoney(balance.creditMinor)}
          tone="good"
          hint={balance.creditMinor > 0n ? "Carried forward to your next bill" : "No credit available"}
        />
        <Stat
          label="Current package"
          value={subscription ? subscription.plan.name : "No active plan"}
          hint={subscription ? `${formatMoney(subscription.plan.priceMinor)} per billing period` : "Contact your provider to get connected"}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,.95fr)]">
        <Card
          title="Your connection"
          description="The service currently attached to your account."
          action={<Link href="/portal/plan" className="text-xs font-semibold text-viridian hover:underline">View plan ↗</Link>}
        >
          {subscription ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[22px] font-semibold tracking-tight text-ink">{subscription.plan.name}</div>
                  <div className="mt-1 text-xs text-ink-muted">{subscription.siteName ? `Service location · ${subscription.siteName}` : "Your active internet package"}</div>
                </div>
                <Badge value={subscription.status} />
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-bone p-4">
                <div>
                  <div className="text-[11px] text-ink-faint">Download</div>
                  <div className="mt-1 font-mono text-lg text-ink">{subscription.plan.downloadKbps >= 1000 ? `${subscription.plan.downloadKbps / 1000} Mbps` : `${subscription.plan.downloadKbps} Kbps`}</div>
                </div>
                <div>
                  <div className="text-[11px] text-ink-faint">Upload</div>
                  <div className="mt-1 font-mono text-lg text-ink">{subscription.plan.uploadKbps >= 1000 ? `${subscription.plan.uploadKbps / 1000} Mbps` : `${subscription.plan.uploadKbps} Kbps`}</div>
                </div>
                <div>
                  <div className="text-[11px] text-ink-faint">Current period ends</div>
                  <div className="mt-1 text-sm font-medium text-ink">{subscription.currentPeriodEnd.toISOString().slice(0, 10)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-ink-faint">Data used</div>
                  <div className="mt-1 text-sm font-medium text-ink">{formatBytes(usedBytes)}</div>
                </div>
              </div>
              <Link href="/portal/usage" className="inline-flex text-xs font-semibold text-viridian hover:underline">See usage history ↗</Link>
            </div>
          ) : (
            <p className="py-4 text-sm leading-relaxed text-ink-muted">There is no active subscription on this account. Contact your provider to arrange a connection.</p>
          )}
        </Card>

        <Card
          title="Latest invoice"
          description={latestInvoice ? latestInvoice.number : "Your billing activity"}
          action={<Link href="/portal/invoices" className="text-xs font-semibold text-viridian hover:underline">All invoices ↗</Link>}
        >
          {latestInvoice ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-ink-muted">Invoice status</span>
                <Badge value={latestInvoice.status} />
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-ink-muted">Issued</span>
                <span className="font-medium text-ink">{latestInvoice.issuedAt.toISOString().slice(0, 10)}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-ink-muted">Due date</span>
                <span className="font-medium text-ink">{latestInvoice.dueAt.toISOString().slice(0, 10)}</span>
              </div>
              <div className="flex items-center justify-between border-t border-hair pt-3">
                <span className="text-sm font-medium text-ink">Invoice total</span>
                <span className="font-mono text-lg font-semibold text-ink">{formatMoney(latestInvoice.totalMinor)}</span>
              </div>
            </div>
          ) : (
            <p className="py-4 text-sm text-ink-muted">No invoices have been issued on this account yet.</p>
          )}
        </Card>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Recent payments" description="Payments recorded against your account." action={<Link href="/portal/pay" className="text-xs font-semibold text-viridian hover:underline">Payment details ↗</Link>}>
          <Table headers={["Date", "Amount", "Status"]} empty="No payments have been recorded yet.">
            {payments.slice(0, 5).map((payment) => (
              <tr key={payment.id}>
                <td className="px-3 py-3 text-xs text-ink-muted">{payment.createdAt.toISOString().slice(0, 10)}</td>
                <td className="px-3 py-3 font-mono text-sm text-ink">{formatMoney(payment.amountMinor)}</td>
                <td className="px-3 py-3"><Badge value={payment.status} /></td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Quick access" description="Common account tasks, without calling the office.">
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              { href: "/portal/pay", title: "Pay a bill", detail: "Settle an outstanding invoice" },
              { href: "/portal/topup", title: "Buy a top-up", detail: "Add data or account credit" },
              { href: "/portal/vouchers", title: "My vouchers", detail: "View redeemed Wi-Fi vouchers" },
              { href: "/portal/tickets", title: "Get support", detail: "Ask your provider for help" },
            ].map((item) => (
              <Link key={item.href} href={item.href} className="rounded-xl border border-hair bg-paper p-4 transition hover:border-viridian/40 hover:bg-white">
                <div className="text-sm font-semibold text-ink">{item.title}</div>
                <div className="mt-1 text-xs leading-relaxed text-ink-muted">{item.detail}</div>
                <div className="mt-3 text-xs font-semibold text-viridian">Open ↗</div>
              </Link>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
