import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import {
  availableMoves,
  listAssignableStaff,
  listWorkOrderTargets,
  listWorkOrders,
  workOrderCounts,
  WORK_ORDER_STATUSES,
} from "@/lib/work-orders";
import { Card, Table, Badge, PageHeader, EmptyState, StatStrip } from "@/components/ui";
import { WorkOrderActions } from "@/components/work-order-actions";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
import { WorkOrderCreate } from "@/components/work-order-create";

export const dynamic = "force-dynamic";

/**
 * The field work desk.
 *
 * A work order is a job for a technician against a subscriber, and the
 * screen answers three questions about it: what is outstanding, who is
 * going, and what happened to the ones that are done.
 *
 * The states are the ones the platform enforces, so the row shows the real
 * state and the buttons on it are the moves that are actually allowed from
 * there. A finished order has no buttons on it — it is finished.
 */
export default async function WorkOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; mine?: string }>;
}) {
  const { status, mine } = await searchParams;
  const session = await requireStaff("/dashboard/work-orders");

  const loaded = await loadTogether([
    listWorkOrders(session, {
      status: status ?? "all",
      mine: mine === "1",
    }),
    listAssignableStaff(session),
    listWorkOrderTargets(session),
    workOrderCounts(session),
  ] as const);

  const header = (
    <PageHeader
      title="Field work orders"
      description="Installations and repairs, assigned to a technician, tracked to the subscriber record."
      action={
        <Link
          href="/dashboard/tickets"
          className="rounded-panel border border-zinc-800 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700"
        >
          Support tickets
        </Link>
      }
    />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Field work orders" />
      </>
    );
  }

  const [orders, staff, targets, counts] = loaded.value;

  const openCount =
    (counts.scheduled ?? 0) + (counts.dispatched ?? 0) + (counts.in_progress ?? 0);

  return (
    <>
      {header}

      <StatStrip
        className="mb-6"
        stats={[
          { label: "Open jobs", value: openCount, tone: openCount > 0 ? "warn" : "good" },
          { label: "Scheduled", value: counts.scheduled ?? 0 },
          { label: "On the road", value: (counts.dispatched ?? 0) + (counts.in_progress ?? 0) },
          { label: "Completed", value: counts.completed ?? 0, tone: "good" },
        ]}
      />

      <div id="raise-work-order" className="mb-4 scroll-mt-16">
        <Card
          title="Raise a work order"
          description="Against a subscriber, so the visit can be checked afterwards"
        >
          <WorkOrderCreate targets={targets} staff={staff} />
        </Card>
      </div>

      <Card
        title="Work orders"
        description={`${orders.length} shown`}
        action={
          <form method="get" className="flex flex-wrap items-center gap-2">
            <select
              name="status"
              defaultValue={status ?? "all"}
              className="rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="all">Every state</option>
              {WORK_ORDER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-1.5 text-[12.5px] text-zinc-500">
              <input
                type="checkbox"
                name="mine"
                value="1"
                defaultChecked={mine === "1"}
                className="rounded border-zinc-700 bg-zinc-950 text-emerald-500"
              />
              Only mine
            </label>

            <button className="rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700">
              Filter
            </button>
          </form>
        }
      >
        {orders.length === 0 ? (
          <EmptyState message="No work orders on this list." />
        ) : (
          <Table
            headers={[
              "Ref",
              "Kind",
              "Subscriber",
              "Site",
              "Engineer",
              "Priority",
              "State",
              "Scheduled",
              "",
            ]}
            columns={[
              {},
              {},
              {},
              { hideBelow: "lg" },
              { hideBelow: "xl" },
              {},
              {},
              { hideBelow: "lg" },
              {},
            ]}
          >
            {orders.map((order) => (
              <tr key={order.id} className="transition-colors hover:bg-zinc-800/25">
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12.5px] text-zinc-300">
                  {order.reference}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-400">
                  {order.kind}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  {order.customerId ? (
                    <Link
                      href={`/dashboard/customers?customer=${order.customerId}`}
                      className="text-zinc-200 hover:text-emerald-400"
                    >
                      {order.customerName}
                    </Link>
                  ) : (
                    <span className="text-zinc-500">—</span>
                  )}
                  {order.planName ? (
                    <span className="ml-1.5 text-[12px] text-zinc-500">
                      {order.planName}
                    </span>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                  {order.siteName ?? "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-zinc-500">
                  {order.assignedToName ?? "—"}
                </td>
                <td className="px-3 py-2.5">
                  <Badge
                    value={
                      order.priority === "urgent"
                        ? "overdue"
                        : order.priority === "high"
                          ? "pending"
                          : "unused"
                    }
                  >
                    {order.priority}
                  </Badge>
                </td>
                <td className="px-3 py-2.5">
                  <Badge value={badgeFor(order.status)}>
                    {order.status.replace(/_/g, " ")}
                  </Badge>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-zinc-500">
                  {order.scheduledFor
                    ? order.scheduledFor.toISOString().slice(0, 16).replace("T", " ")
                    : "—"}
                </td>
                <td className="px-3 py-2.5">
                  <WorkOrderActions
                    workOrderId={order.id}
                    moves={availableMoves(order.status)}
                    staff={staff}
                    currentAssignee={order.assignedToId}
                  />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

/**
 * The badge tone for a work order's state.
 *
 * An order that is on the road is the good case, and an order that is
 * finished is the finished case — so neither is drawn as a warning. Only
 * the cancelled order is quiet.
 */
function badgeFor(status: string): string {
  switch (status) {
    case "scheduled":
      return "pending";
    case "dispatched":
      return "working";
    case "in_progress":
      return "in_progress";
    case "completed":
      return "resolved";
    case "cancelled":
      return "cancelled";
    default:
      return "unused";
  }
}
