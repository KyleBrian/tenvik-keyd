import { requireStaff } from "@/lib/auth";
import { listVouchers, listVoucherBatches, listPlans, listNasDevices } from "@/lib/data";
import { voucherSales } from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState, Stat } from "@/components/ui";
import { VoucherStore } from "@/components/voucher-store";

export const dynamic = "force-dynamic";

/**
 * What a voucher status means on the counter.
 *
 * The platform calls a redeemed code "active", because that is what the
 * subscription it created is. The operator calls it sold.
 */
const VOUCHER_STATUS: Record<string, string> = {
  unused: "not sold",
  active: "sold",
  expired: "expired",
  disabled: "disabled",
};

/**
 * Hotspot vouchers.
 *
 * The counter. A batch of codes is made here and sold off the shelf; a
 * code is redeemed here when somebody pays for it.
 *
 * The list underneath is the operator's record of what has been sold.
 * Raw codes are not displayed in the register. Persistent batch history
 * supports reprinting and export; at-rest code protection is tracked in
 * issue #104 and remains a production security requirement.
 */
export default async function VouchersPage() {
  const session = await requireStaff("/dashboard/vouchers");
  const [vouchers, batches, plans, devices, sales] = await Promise.all([
    listVouchers(session),
    listVoucherBatches(session),
    listPlans(session),
    listNasDevices(session),
    voucherSales(session.tenantId),
  ]);

  const soldValue = sales
    .filter((bucket) => bucket.bucket === "active")
    .reduce((sum, bucket) => sum + bucket.amountMinor, 0n);
  const onShelf = sales
    .filter((bucket) => bucket.bucket === "unused")
    .reduce((sum, bucket) => sum + bucket.amountMinor, 0n);

  // Summary cards use the full SQL aggregation, not the latest 100 rows
  // displayed in the register below.
  const count = (bucket: string) =>
    sales.find((row) => row.bucket === bucket)?.itemCount ?? 0;
  const unused = count("unused");
  const used = count("active");
  const expired = count("expired");

  return (
    <>
      <PageHeader
        title="Hotspot vouchers"
        description="Prepaid codes for walk-in customers, and the counter where they are sold"
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Unsold" value={unused} hint={formatMoney(onShelf)} />
        <Stat label="Redeemed" value={used} tone="good" hint={formatMoney(soldValue)} />
        <Stat label="Expired" value={expired} tone={expired > 0 ? "warn" : "good"} />
        <Stat
          label="Sell-through"
          value={`${unused + used > 0 ? Math.round((used / (unused + used)) * 100) : 0}%`}
          hint="Of the shelf"
        />
        <Stat
          label="Stock value"
          value={formatMoney(onShelf)}
          hint="Money already on the shelf"
        />
      </div>

      <div className="mb-4">
        <VoucherStore
          plans={plans.map((p) => ({
            id: p.id,
            name: p.name,
            priceMinor: p.priceMinor.toString(),
            validityDays: p.validityDays,
            downloadKbps: p.downloadKbps,
            uploadKbps: p.uploadKbps,
            dataCapBytes: p.dataCapBytes.toString(),
            sessionTimeoutSeconds: p.sessionTimeoutSeconds,
            onlineTimeLimitSeconds: p.onlineTimeLimitSeconds,
            maxDevices: p.maxDevices,
            hotspotDataLimitBytes: p.hotspotDataLimitBytes.toString(),
          }))}
          routers={devices.map((d) => ({ id: d.id, name: d.name }))}
        />
      </div>

      <Card title="Voucher batches">
        {batches.length === 0 ? (
          <EmptyState message="No persistent voucher batches yet. Newly generated batches will appear here." />
        ) : (
          <>
            <p className="mb-3 text-xs text-zinc-500">
              The latest 50 named batches. Reprint or export available codes after leaving the generation screen. Older vouchers created before batch history remain in the register below.
            </p>
            <Table headers={["Batch", "Plan", "Codes", "Available", "Redeemed", "Expired", "Disabled", "Redeem by", "Value", "Actions"]}>
              {batches.map((batch) => (
                <tr key={batch.id}>
                  <td className="px-3 py-2 text-zinc-200">
                    <div className="font-medium">{batch.name}</div>
                    <div className="mt-1 text-[11px] text-zinc-500">
                      {batch.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-400">{batch.plan.name}</td>
                  <td className="px-3 py-2 font-mono text-zinc-300">{batch._count.vouchers}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">{batch.availableCount}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">{batch.redeemedCount}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">{batch.expiredCount}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">{batch.disabledCount}</td>
                  <td className="px-3 py-2 font-mono text-zinc-500">
                    {batch.redeemByExpiresAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {formatMoney(batch.priceMinor, batch.currency)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={`/api/vouchers/print?format=sheet&batchId=${encodeURIComponent(batch.id)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-emerald-300 underline underline-offset-4"
                      >
                        Print
                      </a>
                      <a
                        href={`/api/vouchers/print?format=csv&batchId=${encodeURIComponent(batch.id)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-zinc-300 underline underline-offset-4"
                      >
                        CSV
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </>
        )}
      </Card>

      <Card title="Voucher register">
        {vouchers.length === 0 ? (
          <EmptyState message="No vouchers generated." />
        ) : (
          <>
            <p className="mb-3 text-xs text-zinc-500">
              Showing the 100 most recently created vouchers. The summary figures above include all voucher stock.
            </p>
            <Table headers={["Plan", "Access", "Price", "Status", "Sold", "Redeem by"]}>
            {vouchers.map((v) => (
              <tr key={v.id}>
                <td className="px-3 py-2 text-zinc-300">{v.plan.name}</td>
                <td className="px-3 py-2 font-mono text-zinc-400">
                  {v.accessType === "hotspot" ? `${v.plan.validityDays} days` : "Monthly"}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-400">
                  {formatMoney(v.priceMinor)}
                </td>
                <td className="px-3 py-2">
                  {/* The status in the database is the platform's word —
                      "active" for a code that has been redeemed. The
                      operator thinks in terms of what happened to the
                      code on the counter, so the word they see is the
                      one that describes their shelf. */}
                  <Badge value={v.status}>{VOUCHER_STATUS[v.status] ?? v.status}</Badge>
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {v.usedAt ? v.usedAt.toISOString().slice(0, 10) : "—"}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {v.expiresAt.toISOString().slice(0, 10)}
                </td>
              </tr>
            ))}
            </Table>
          </>
        )}
      </Card>
    </>
  );
}
