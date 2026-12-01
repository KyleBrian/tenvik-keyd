import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import {
  listWarehouseItems,
  listWarehouseMovements,
  warehouseCategories,
  warehouseSummary,
} from "@/lib/inventory-warehouse";
import { Card, Table, Badge, PageHeader, EmptyState, StatStrip } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * The warehouse.
 *
 * What is on the shelf, what is out with a customer, and how each piece
 * got where it is. The register — what each item IS, and the record of
 * the things that are bought, sold and written off — is a separate screen
 * and a separate agent's work, so this page links to it rather than
 * keeping a second copy of the same rows.
 */
export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; category?: string; q?: string }>;
}) {
  const { status, category, q } = await searchParams;
  const session = await requireStaff("/dashboard/inventory");

  const [items, movements, summary, categories] = await Promise.all([
    listWarehouseItems(session, {
      status: status ?? "all",
      category: category ?? "all",
      search: q ?? undefined,
    }),
    listWarehouseMovements(session),
    warehouseSummary(session),
    warehouseCategories(session),
  ]);

  return (
    <>
      <PageHeader
        title="Warehouse and inventory"
        description="What is in stock, what is out with a customer, and the movement history behind both."
        action={
          <Link
            href="/dashboard/equipment"
            className="rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            Equipment register
          </Link>
        }
      />

      <StatStrip
        className="mb-6"
        stats={[
          { label: "In stock", value: summary.inStock, tone: "good" },
          {
            label: "Out with customers",
            value: summary.deployed,
            hint: "held against a subscriber",
          },
          {
            label: "In service",
            value: summary.inService,
          },
          {
            label: "Faulty",
            value: summary.faulty,
            tone: summary.faulty > 0 ? "bad" : "neutral",
          },
        ]}
      />

      <Card
        title="The stock"
        description={`${items.length} shown`}
        action={
          <form method="get" className="flex flex-wrap items-center gap-2">
            <input
              name="q"
              defaultValue={q ?? ""}
              placeholder="Name, serial, model or place"
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60"
            />
            <select
              name="status"
              defaultValue={status ?? "all"}
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="all">Every state</option>
              {["in_stock", "in_service", "faulty", "retired"].map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
            <select
              name="category"
              defaultValue={category ?? "all"}
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="all">Every category</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button className="rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700">
              Filter
            </button>
          </form>
        }
      >
        {items.length === 0 ? (
          <EmptyState
            message="Nothing in the warehouse matches. The register is where equipment is added."
            action={
              <Link
                href="/dashboard/equipment"
                className="rounded-panel border border-zinc-800 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700"
              >
                Open the equipment register
              </Link>
            }
          />
        ) : (
          <Table
            headers={[
              "Item",
              "Category",
              "Serial",
              "Model",
              "Where",
              "State",
              "Held by",
            ]}
            columns={[
              {},
              { hideBelow: "lg" },
              {},
              { hideBelow: "xl" },
              { hideBelow: "lg" },
              {},
              {},
            ]}
          >
            {items.map((item) => (
              <tr key={item.id} className="transition-colors hover:bg-zinc-800/25">
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-200">
                  {item.name}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                  {item.category}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-400">
                  {item.serialNumber ?? "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                  {item.model ?? "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                  {item.location ?? "—"}
                </td>
                <td className="px-3 py-2.5">
                  <Badge value={tone(item.status)}>
                    {item.status.replace(/_/g, " ")}
                  </Badge>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  {item.customerId ? (
                    <Link
                      href={`/dashboard/customers?customer=${item.customerId}`}
                      className="text-zinc-300 hover:text-emerald-400"
                    >
                      {item.customerName}
                    </Link>
                  ) : (
                    <span className="text-zinc-500">—</span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="mt-4">
        <Card
          title="Movement history"
          description={
            summary.lastMovementAt
              ? `${summary.movements} movements — last one ${summary.lastMovementAt
                  .toISOString()
                  .slice(0, 16)
                  .replace("T", " ")}`
              : `${summary.movements} movements`
          }
        >
          {movements.length === 0 ? (
            <EmptyState message="Nothing has moved yet." />
          ) : (
            <Table
              headers={[
                "When",
                "Item",
                "Movement",
                "From",
                "To",
                "By",
                "Reason",
              ]}
              columns={[
                {},
                {},
                {},
                { hideBelow: "lg" },
                {},
                { hideBelow: "xl" },
                { hideBelow: "xl" },
              ]}
            >
              {movements.map((movement) => (
                <tr
                  key={movement.id}
                  className="transition-colors hover:bg-zinc-800/25"
                >
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                    {movement.movedAt.toISOString().slice(0, 16).replace("T", " ")}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-zinc-200">
                    {movement.equipmentName}
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge value={tone(movement.kind)}>
                      {movement.kind}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                    {movement.fromCustomerName ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-zinc-400">
                    {movement.toCustomerName ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                    {movement.movedByName ?? "—"}
                  </td>
                  <td className="max-w-[28ch] truncate px-3 py-2.5 text-[12px] text-zinc-500">
                    {movement.reason ?? "—"}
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

/**
 * The badge tone for a stock state.
 *
 * Faulty is the only one that is loud, because it is the only one an
 * operator has to do something about today.
 */
function tone(status: string): string {
  switch (status) {
    case "in_stock":
      return "active";
    case "in_service":
      return "working";
    case "faulty":
      return "failed";
    case "retired":
      return "cancelled";
    case "issued":
      return "applied";
    case "returned":
      return "resolved";
    case "replaced":
      return "reminder";
    case "swap":
      return "escalate";
    default:
      return "unused";
  }
}
