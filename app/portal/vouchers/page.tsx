import { Badge, Card, PageHeader, Table } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";
import { PortalVoucherDevices } from "@/components/portal-voucher-devices";

/**
 * Redeemed voucher history for the signed-in customer.
 *
 * The query is scoped by the customer ID in the portal session. Voucher
 * bearer codes are never returned to the browser or shown in this history.
 */
export default async function PortalVouchersPage() {
  const session = await requirePortalSession();
  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });
  const vouchers = overview?.vouchers ?? [];

  return (
    <>
      <PageHeader
        title="Vouchers"
        description="Your redeemed Wi-Fi vouchers and their validity"
      />
      <Card>
        <Table
          headers={["Package", "Price", "Status", "Activated", "Redeem by"]}
          empty="No redeemed vouchers are linked to this account yet."
        >
          {vouchers.map((voucher) => (
            <tr key={voucher.id}>
              <td className="px-3 py-2 text-ink">
                <div>{voucher.plan.name}</div>
                <div className="text-xs text-ink-muted">
                  {voucher.plan.validityDays} day{voucher.plan.validityDays === 1 ? "" : "s"}
                </div>
              </td>
              <td className="px-3 py-2 font-mono text-ink-muted">
                {formatMoney(voucher.priceMinor, voucher.currency)}
              </td>
              <td className="px-3 py-2">
                <Badge value={voucher.status} />
              </td>
              <td className="px-3 py-2 text-ink-muted">
                {voucher.usedAt ? voucher.usedAt.toISOString().slice(0, 10) : "—"}
              </td>
              <td className="px-3 py-2 text-ink-muted">
                {voucher.expiresAt.toISOString().slice(0, 10)}
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      {vouchers.filter((voucher) => voucher.status === "active").length > 0 ? (
        <div className="mt-4 space-y-3">
          {vouchers
            .filter((voucher) => voucher.status === "active")
            .map((voucher) => (
              <Card key={voucher.id} title={`${voucher.plan.name} · Devices`}>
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
