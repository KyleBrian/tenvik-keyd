import { requireStaff } from "@/lib/auth";
import { listEquipment } from "@/lib/data";
import { Card, Table, Badge, PageHeader, EmptyState, Stat } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function EquipmentPage() {
  const session = await requireStaff("/dashboard/equipment");
  const items = await listEquipment(session);

  const inService = items.filter((e) => e.status === "in_service").length;
  const inStock = items.filter((e) => e.status === "in_stock").length;
  const faulty = items.filter((e) => e.status === "faulty").length;

  return (
    <>
      <PageHeader
        title="Equipment"
        description="Routers, OLTs, switches and customer-premises devices"
      />

      <div className="mb-4 grid grid-cols-3 gap-3">
        <Stat label="In service" value={inService} tone="good" />
        <Stat label="In stock" value={inStock} />
        <Stat label="Faulty" value={faulty} tone={faulty > 0 ? "bad" : "neutral"} />
      </div>

      <Card>
        {items.length === 0 ? (
          <EmptyState message="No equipment recorded." />
        ) : (
          <Table headers={["Name", "Category", "Vendor", "Model", "Serial", "Location", "Status"]}>
            {items.map((e) => (
              <tr key={e.id}>
                <td className="px-3 py-2 font-mono text-zinc-200">{e.name}</td>
                <td className="px-3 py-2 text-zinc-400 capitalize">{e.category}</td>
                <td className="px-3 py-2 text-zinc-400">{e.vendor ?? "—"}</td>
                <td className="px-3 py-2 text-zinc-400">{e.model ?? "—"}</td>
                <td className="px-3 py-2 font-mono text-zinc-500">
                  {e.serialNumber ?? "—"}
                </td>
                <td className="px-3 py-2 text-zinc-400">{e.location ?? "—"}</td>
                <td className="px-3 py-2">
                  <Badge
                    value={
                      e.status === "in_service"
                        ? "active"
                        : e.status === "faulty"
                          ? "failed"
                          : "unused"
                    }
                  >
                    {e.status.replace(/_/g, " ")}
                  </Badge>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
