import { requireStaff } from "@/lib/auth";
import { listIpPools } from "@/lib/data";
import { Card, Table, PageHeader, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function IpamPage() {
  const session = await requireStaff("/dashboard/ipam");
  const pools = await listIpPools(session);

  return (
    <>
      <PageHeader
        title="IP pools"
        description="Address space allocated to each service type"
      />

      <Card>
        {pools.length === 0 ? (
          <EmptyState message="No IP pools defined." />
        ) : (
          <Table headers={["Pool", "CIDR", "Gateway", "DNS", "Purpose", "Status"]}>
            {pools.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2 text-zinc-200">{p.name}</td>
                <td className="px-3 py-2 font-mono text-zinc-300">{p.cidr}</td>
                <td className="px-3 py-2 font-mono text-zinc-400">
                  {p.gateway ?? "—"}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {p.dns ?? "—"}
                </td>
                <td className="px-3 py-2 text-zinc-400 capitalize">{p.purpose}</td>
                <td className="px-3 py-2 font-mono text-zinc-400">
                  {p.isActive ? "active" : "disabled"}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
