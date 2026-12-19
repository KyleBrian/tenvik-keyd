import { requireStaff } from "@/lib/auth";
import { listVouchers, listVoucherBatches, listPlans, listNasDevices } from "@/lib/data";
import { voucherSales } from "@/lib/console/insights";
import { formatMoney } from "@/lib/analytics";
import { priceForSalesChannel } from "@/lib/plans/pricing";
import { Card, Table, Badge, PageHeader, EmptyState, Stat } from "@/components/ui";
import { VoucherStore } from "@/components/voucher-store";
import { DisableVoucherBatch } from "@/components/disable-voucher-batch";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";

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
 * Prepaid vouchers for PPPoE and HotSpot access.
*
 * The counter. A batch of codes is made here and sold off the shelf; a
 * code is redeemed here when somebody pays for it.
 *
 * The list underneath is the operator's record of what has been sold.
 * Raw codes are not displayed in the register. Persistent batch history
 * supports reprinting and export; at-rest code protection is tracked in
 * issue #104 and remains a production security requirement.
 */
export default async function VouchersPage({
  searchParams,
}: {
  searchParams?: Promise<{
    voucherPage?: string | string[];
    batchPage?: string | string[];
  }>;
}) {
  const session = await requireStaff("/dashboard/vouchers");
  const params = searchParams ? await searchParams : {};
  const pageNumber = (value: string | string[] | undefined) => {
    const parsed = Number(Array.isArray(value) ? value[0] : value ?? 1);
    return Number.isFinite(parsed) ? Math.max(1, Math.floor(parsed)) : 1;
  };
  const requestedVoucherPage = pageNumber(params.voucherPage);
  const requestedBatchPage = pageNumber(params.batchPage);
  const loaded = await loadTogether([
    listVouchers(session, requestedVoucherPage),
    listVoucherBatches(session, requestedBatchPage),
    listPlans(session),
    listNasDevices(session),
    voucherSales(session.tenantId),
  ] as const);

  const header = (
    <PageHeader
      title="Prepaid vouchers"
      description="Prepaid access codes for HotSpot and PPPoE customers, and the counter where they are sold"
    />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Prepaid vouchers" />
      </>
    );
  }

  const [vouchers, batches, plans, devices, sales] = loaded.value;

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
      {header}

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
          plans={plans
            .filter((p) => p.isActive && p.prepaidEnabled && (p.supportsHotspot || p.supportsPppoe))
            .map((p) => ({
            id: p.id,
            name: p.name,
            priceMinor: priceForSalesChannel(p, "prepaid").toString(),
            validityDays: p.validityDays,
            downloadKbps: p.downloadKbps,
            uploadKbps: p.uploadKbps,
            dataCapBytes: p.dataCapBytes.toString(),
            sessionTimeoutSeconds: p.sessionTimeoutSeconds,
            onlineTimeLimitSeconds: p.onlineTimeLimitSeconds,
            maxDevices: p.maxDevices,
            hotspotDataLimitBytes: p.hotspotDataLimitBytes.toString(),
            supportsHotspot: p.supportsHotspot,
            supportsPppoe: p.supportsPppoe,
          }))}
          routers={devices.map((d) => ({ id: d.id, name: d.name }))}
        />
      </div>

      <Card title="Voucher batches">
        {batches.items.length === 0 ? (
          <EmptyState message="No persistent voucher batches yet. Newly generated batches will appear here." />
        ) : (
          <>
            <p className="mb-3 text-xs text-zinc-500">
              All named voucher batches, 50 per page. Reprint or export available codes after leaving the generation screen. Older vouchers created before batch history remain in the register below.
            </p>
            <Table headers={["Batch", "Plan", "Router / site", "Codes", "Available", "Redeemed", "Expired", "Disabled", "Redeem by", "Value", "Actions"]}>
              {batches.items.map((batch) => (
                <tr key={batch.id}>
                  <td className="px-3 py-2 text-zinc-200">
                    <div className="font-medium">{batch.name}</div>
                    <div className="mt-1 text-[11px] text-zinc-500">
                      {batch.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-400">{batch.plan.name}</td>
                  <td className="px-3 py-2 text-zinc-400">
                    {batch.nasDevice
                      ? `${batch.nasDevice.name}${batch.nasDevice.site?.name ? ` · ${batch.nasDevice.site.name}` : ""}`
                      : "Any router"}
                  </td>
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
                      <DisableVoucherBatch
                        batchId={batch.id}
                        batchName={batch.name}
                        availableCount={batch.availableCount}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
            <div className="mt-3 flex items-center justify-between text-xs text-zinc-500">
              <span>{batches.total} batches · page {batches.page} of {batches.pageCount}</span>
              <div className="flex gap-3">
                {batches.page > 1 && (
                  <a
                    href={`/dashboard/vouchers?batchPage=${batches.page - 1}&voucherPage=${vouchers.page}`}
                    className="text-emerald-300 underline underline-offset-4"
                  >
                    Previous
                  </a>
                )}
                {batches.page < batches.pageCount && (
                  <a
                    href={`/dashboard/vouchers?batchPage=${batches.page + 1}&voucherPage=${vouchers.page}`}
                    className="text-emerald-300 underline underline-offset-4"
                  >
                    Next
                  </a>
                )}
              </div>
            </div>
          </>
        )}
      </Card>

      <Card title="Voucher register">
        {vouchers.items.length === 0 ? (
          <EmptyState message="No vouchers generated." />
        ) : (
          <>
            <p className="mb-3 text-xs text-zinc-500">
              All voucher records, 100 per page. The summary figures above include all voucher stock.
            </p>
            <Table headers={["Plan", "Access", "Price", "Status", "Sold", "Redeem by"]}>
            {vouchers.items.map((v) => (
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
            <div className="mt-3 flex items-center justify-between text-xs text-zinc-500">
              <span>{vouchers.total} vouchers · page {vouchers.page} of {vouchers.pageCount}</span>
              <div className="flex gap-3">
                {vouchers.page > 1 && (
                  <a
                    href={`/dashboard/vouchers?batchPage=${batches.page}&voucherPage=${vouchers.page - 1}`}
                    className="text-emerald-300 underline underline-offset-4"
                  >
                    Previous
                  </a>
                )}
                {vouchers.page < vouchers.pageCount && (
                  <a
                    href={`/dashboard/vouchers?batchPage=${batches.page}&voucherPage=${vouchers.page + 1}`}
                    className="text-emerald-300 underline underline-offset-4"
                  >
                    Next
                  </a>
                )}
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
