import { requireStaff } from "@/lib/auth";
import { listVouchers } from "@/lib/data";
import { formatMoney } from "@/lib/analytics";
import { Card, Table, Badge, PageHeader, EmptyState, Stat } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function VouchersPage() {
  const session = await requireStaff("/dashboard/vouchers");
  const vouchers = await listVouchers(session);

  const unused = vouchers.filter((v) => v.status === "unused").length;
  const used = vouchers.filter((v) => v.status === "active").length;

  return (
    <>
      <PageHeader
        title="Hotspot vouchers"
        description="Prepaid codes for walk-in customers"
      />

      <div className="mb-4 grid grid-cols-2 gap-3">
        <Stat label="Unused" value={unused} />
        <Stat label="Redeemed" value={used} tone="good" />
      </div>

      <Card>
        {vouchers.length === 0 ? (
          <EmptyState message="No vouchers generated." />
        ) : (
          <Table headers={["Code", "Plan", "Price", "Status", "Expires"]}>
            {vouchers.map((v) => (
              <tr key={v.id}>
                <td className="px-3 py-2 font-mono text-emerald-400">{v.code}</td>
                <td className="px-3 py-2 text-zinc-300">{v.plan.name}</td>
                <td className="px-3 py-2 font-mono text-zinc-400">
                  {formatMoney(v.priceMinor)}
                </td>
                <td className="px-3 py-2">
                  <Badge value={v.status} />
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {v.expiresAt.toISOString().slice(0, 10)}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
