import { requireStaff } from "@/lib/auth";
import {
  loadEquipmentCustomers,
  loadEquipmentRegister,
  filterEquipment,
  parseEquipmentFilters,
  summariseEquipment,
} from "@/lib/equipment-register";
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_STATUSES,
} from "@/lib/equipment-catalogue";
import {
  Card,
  EmptyState,
  Input,
  PageHeader,
  Select,
  StatStrip,
  Table,
} from "@/components/ui";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
import {
  EquipmentCategorySelect,
  EquipmentRowActions,
  EquipmentStatusSelect,
} from "@/components/equipment-actions";
import { EquipmentCreateForm } from "@/components/equipment-create-form";
import { listWarehouseMovements, warehouseSummary } from "@/lib/inventory-warehouse";

export const dynamic = "force-dynamic";

/**
 * The equipment register.
 *
 * Routers, OLTs, switches, the boxes at customers' premises, the antennas
 * and the power — what the ISP owns, what state it is in, who is holding
 * it, and what has happened to it.
 *
 * WHY IT IS A REGISTER AND NOT A TABLE
 *
 * A register is a record you keep. It is written to, not just read from,
 * and the thing that makes it worth keeping is the history: a box that came
 * back from one customer and went to another, a router that was marked
 * faulty at Kilimani and has not been seen since.
 *
 * So this page can add an item, change what an item is, change its state,
 * retire it, delete it — and every one of those changes that matters to the
 * life of the unit is written to the movement log.
 *
 * THE FILTERS ARE IN THE URL
 *
 * A filter is a GET, so the list is a link. An operator can send a
 * colleague "the faulty routers" and the colleague opens the same list. The
 * form is a plain form: it works with JavaScript switched off, on a phone
 * in a server room, on the way to a customer whose line is down.
 *
 * THE COUNTS ARE OVER EVERYTHING
 *
 * The strip at the top counts the whole estate, not the filtered list. A
 * filter that changes the totals is a filter that can lie: an operator who
 * filtered to one category and saw "3 items" would be right about the
 * filter and wrong about the estate. The list says how many are showing;
 * the strip says how many there are.
 */
export default async function EquipmentPage({
  searchParams,
}: {
  searchParams: Promise<{
    category?: string;
    status?: string;
    q?: string;
  }>;
}) {
  const session = await requireStaff("/dashboard/equipment");
  const params = await searchParams;

  const filters = parseEquipmentFilters(params);

  const loaded = await loadTogether([
    loadEquipmentRegister(session.tenantId),
    loadEquipmentCustomers(session.tenantId),
    listWarehouseMovements(session),
    warehouseSummary(session),
  ] as const);

  const header = (
    <PageHeader
      title="Equipment & stock"
            action={
        <a
          href="#add-equipment"
          className="inline-flex min-h-9 items-center justify-center rounded-lg bg-emerald-500 px-3 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
        >
          Record something new
        </a>
      }
    />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Equipment" />
      </>
    );
  }

  const [items, customers, movements, warehouse] = loaded.value;

  const shown = filterEquipment(items, filters);
  const summary = summariseEquipment(items);

  return (
    <>
      {header}

      <StatStrip
        className="mb-4"
        stats={[
          {
            label: "Items",
            value: summary.total,
            hint: "Everything on this register",
          },
          {
            label: "In service",
            value: summary.byStatus.in_service ?? 0,
            tone: (summary.byStatus.in_service ?? 0) > 0 ? "good" : "neutral",
            hint: "Carrying traffic or in use",
          },
          {
            label: "In stock",
            value: summary.byStatus.in_stock ?? 0,
            hint: "On the shelf, ready to issue",
          },
          {
            label: "Faulty",
            value: summary.byStatus.faulty ?? 0,
            tone: (summary.byStatus.faulty ?? 0) > 0 ? "bad" : "neutral",
            hint: "Out of service, waiting to be seen to",
          },
          {
            label: "Retired",
            value: summary.byStatus.retired ?? 0,
            hint: "Out of the estate, kept for the record",
          },
          {
            label: "With a customer",
            value: summary.assigned,
            hint: "Issued to somebody",
          },
        ]}
      />

      {summary.unknownStatus > 0 ? (
        <Card
          className="mb-4"
          tone="attention"
          title="Some items carry a state this platform does not know"
          description="They are still on the register and still counted"
        >
          <p className="text-[13px] leading-relaxed text-zinc-400">
            {summary.unknownStatus} {summary.unknownStatus === 1 ? "item has" : "items have"}{" "}
            a state the platform does not know. Change it with the picker on
            the row.
          </p>
        </Card>
      ) : null}

      <Card
        className="mb-4"
        title="Filters"
        description="The list is a link: whatever is set here is in the address bar"
      >
        <form method="get" action="/dashboard/equipment" className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Input
              label="What it is"
              name="category"
              defaultValue={filters.category === "all" ? "" : filters.category}
              placeholder="any kind, or leave blank for all"
              list="equipment-categories-filter"
            />
            <datalist id="equipment-categories-filter">
              {EQUIPMENT_CATEGORIES.map((category) => (
                <option key={category.value} value={category.value} />
              ))}
            </datalist>

            <Select
              label="State"
              name="status"
              defaultValue={filters.status}
              options={[
                { value: "all", label: "Every state" },
                ...EQUIPMENT_STATUSES.map((status) => ({
                  value: status.value,
                  label: status.label,
                })),
              ]}
            />

            <Input
              label="Search"
              name="q"
              defaultValue={filters.search}
              placeholder="serial number, model or location"
              hint="The name, the serial number, the vendor, the model, the place or the customer"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
            >
              Apply the filters
            </button>

            <a
              href="/dashboard/equipment"
              className="rounded-panel border border-zinc-800 px-3 py-2 text-sm text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
            >
              Clear
            </a>
          </div>
        </form>
      </Card>

      <Card
        className="mb-4"
        title="The register"
        description={
          shown.length === items.length
            ? "Every item on this register"
            : `${shown.length} of ${items.length} items`
        }
      >
        {shown.length === 0 ? (
          <EmptyState
            message={
              items.length === 0
                ? "Nothing has been recorded yet. Record the first router, and the register starts."
                : "No item matches those filters. Clear them and try again."
            }
          />
        ) : (
          <Table
            headers={[
              "Name",
              "What it is",
              "Vendor",
              "Model",
              "Serial",
              "Location",
              "Who holds it",
              "State",
              "History",
              "",
            ]}
            columns={[
              { align: "left" },
              { align: "left" },
              { align: "left", hideBelow: "md" },
              { align: "left", hideBelow: "lg" },
              { align: "left", hideBelow: "xl" },
              { align: "left", hideBelow: "sm" },
              { align: "left", hideBelow: "md" },
              { align: "left" },
              { align: "left", hideBelow: "lg" },
              { align: "left" },
            ]}
          >
            {shown.map((item) => (
              <tr key={item.id}>
                <td className="px-3 py-2">
                  <span className="font-mono text-zinc-200">{item.name}</span>
                  {item.ipAddress ? (
                    <div className="mt-0.5 font-mono text-[10.5px] text-zinc-500">
                      {item.ipAddress}
                    </div>
                  ) : null}
                </td>

                <td className="px-3 py-2">
                  <EquipmentCategorySelect
                    itemId={item.id}
                    category={item.category}
                  />
                </td>

                <td className="px-3 py-2 text-zinc-400">{item.vendor ?? "—"}</td>

                <td className="px-3 py-2 text-zinc-400">{item.model ?? "—"}</td>

                <td className="px-3 py-2 font-mono text-zinc-500">
                  {item.serialNumber ?? "—"}
                </td>

                <td className="px-3 py-2 text-zinc-400">{item.location ?? "—"}</td>

                <td className="px-3 py-2 text-zinc-400">
                  {item.customerName ?? (
                    <span className="text-zinc-600">in stock</span>
                  )}
                </td>

                <td className="px-3 py-2">
                  <EquipmentStatusSelect itemId={item.id} status={item.status} />
                </td>

                <td className="px-3 py-2 text-[11.5px] text-zinc-500">
                  {item.movements === 0 ? (
                    <span className="text-zinc-600">never moved</span>
                  ) : (
                    <>
                      {item.movements}{" "}
                      {item.movements === 1 ? "movement" : "movements"}
                      <div className="text-[10.5px] text-zinc-600">
                        {item.lastMovementAt
                          ? `last ${item.lastMovementAt.toLocaleDateString("en-GB", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}`
                          : null}
                      </div>
                    </>
                  )}
                </td>

                <td className="px-3 py-2">
                  <EquipmentRowActions
                    item={{
                      id: item.id,
                      name: item.name,
                      category: item.category,
                      vendor: item.vendor,
                      model: item.model,
                      serialNumber: item.serialNumber,
                      ipAddress: item.ipAddress,
                      location: item.location,
                      status: item.status,
                      customerId: item.customerId,
                      customerName: item.customerName,
                      notes: item.notes,
                      purchasedAt: item.purchasedAt,
                    }}
                    customers={customers}
                  />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div id="add-equipment">
        <Card
          title="Record something on the register"
          description="A router, an OLT, a switch, a box for a customer, an antenna or a UPS. Only the name is required."
        >
          <EquipmentCreateForm customers={customers} />
        </Card>
      </div>

      <section className="mt-5">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Movement history</h2>
            <p className="mt-1 text-xs text-zinc-500">
              {warehouse.lastMovementAt
                ? `${warehouse.movements} recorded movements · last ${warehouse.lastMovementAt.toISOString().slice(0, 16).replace("T", " ")}`
                : `${warehouse.movements} recorded movements`}
            </p>
          </div>
          <span className="text-xs text-zinc-500">Latest 100 movements</span>
        </div>
        {movements.length === 0 ? (
          <p className="border-t border-zinc-800 py-5 text-sm text-zinc-500">Nothing has moved yet.</p>
        ) : (
          <Table
            headers={["When", "Item", "Movement", "From", "To", "By", "Reason"]}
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
              <tr key={movement.id} className="transition-colors hover:bg-zinc-800/25">
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                  {movement.movedAt.toISOString().slice(0, 16).replace("T", " ")}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-200">
                  {movement.equipmentName}
                </td>
                <td className="px-3 py-2.5">
                  <span className="text-xs text-zinc-300">{movement.kind.replace(/_/g, " ")}</span>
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
      </section>
    </>
  );
}
