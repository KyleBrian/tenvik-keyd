import { Badge, Card, PageHeader } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";
import { PortalVoucherDevices } from "@/components/portal-voucher-devices";

export const dynamic = "force-dynamic";

export default async function PortalVouchersPage() {
  const session = await requirePortalSession();
  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });
  const vouchers = overview?.vouchers ?? [];
  const active = vouchers.filter((voucher) => voucher.status === "active");

  return (
    <>
      <PageHeader
        title="My vouchers"
        description="Your redeemed Wi-Fi packages, validity and registered devices."
      />

      {vouchers.length === 0 ? (
        <Card title="No voucher history yet">
          <p className="text-sm leading-relaxed text-ink-muted">
            Redeemed Wi-Fi vouchers linked to your account will appear here. Your voucher codes are private and are never shown in this history.
          </p>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {vouchers.map((voucher) => (
            <Card key={voucher.id} className="h-full">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-base font-semibold text-ink">{voucher.plan.name}</div>
                  <div className="mt-1 text-xs text-ink-muted">
                    {voucher.plan.validityDays} day{voucher.plan.validityDays === 1 ? "" : "s"} · {formatMoney(voucher.priceMinor, voucher.currency)}
                  </div>
                </div>
                <Badge value={voucher.status} />
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-3 rounded-xl bg-bone p-3">
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-ink-faint">Activated</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">{voucher.usedAt ? voucher.usedAt.toISOString().slice(0, 10) : "Not activated"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-ink-faint">Redeem by</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">{voucher.expiresAt.toISOString().slice(0, 10)}</dd>
                </div>
              </dl>
              {voucher.status === "active" && (
                <div className="mt-4 flex items-center justify-between gap-3 text-xs text-ink-muted">
                  <span>Device allowance</span>
                  <span className="font-mono text-ink">{voucher.devices.length} / {voucher.plan.maxDevices}</span>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {active.length > 0 ? (
        <div className="mt-6 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Connected devices</h2>
            <p className="mt-1 text-xs text-ink-muted">Manage devices registered against each active voucher.</p>
          </div>
          {active.map((voucher) => (
            <Card key={voucher.id} title={voucher.plan.name} description="Device access for this voucher">
              <PortalVoucherDevices
                voucherId={voucher.id}
                maxDevices={voucher.plan.maxDevices}
                devices={voucher.devices}
              />
            </Card>
          ))}
        </div>
      ) : null}
    </>
  );
}
