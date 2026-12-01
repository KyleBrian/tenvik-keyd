/**
 * Field work orders.
 *
 * A work order is a job for a technician: install a line, repair a fault,
 * upgrade a package, take equipment back. The platform has had the table
 * since the first migration and nothing wrote to it — no row, no state, no
 * way to ask "who is going to Grace's house tomorrow".
 *
 * WHY A STATE MACHINE AND NOT A FREE-FORM STATUS
 *
 * The statuses are scheduled, dispatched, in progress, completed and
 * cancelled, and the order they happen in is not a convention anybody
 * remembers — it is a rule. A work order cannot be completed before it has
 * been dispatched, because "completed" without a dispatch means somebody
 * invented the visit. It cannot be started before it is dispatched, for the
 * same reason. And a completed or cancelled order is finished: moving it
 * again would rewrite a fact about a visit that already happened.
 *
 * So the moves are declared here, once, and every write goes through them.
 * The API route and the page both ask this module what is allowed, so the
 * rule cannot drift between the button and the database.
 *
 * WHY THE CLOSE OF THE LOOP MATTERS
 *
 * An installation work order that finishes is the day the service went
 * live. The subscription carries an `installed_at` column for exactly that,
 * and it is not the same as `created_at`: a subscriber can be created before
 * the technician reaches the house. So completing an install sets the date
 * the service actually went live, which is what "how long have we had this
 * customer" is answered from. Without that write the work order is a piece
 * of paper: the visit happened and the subscriber's record does not know.
 */

import { withTenant, type TenantClient } from "./db";
import type { StaffSession } from "./auth";

/** The kinds of visit a work order can be for. */
export const WORK_ORDER_KINDS = ["install", "repair", "upgrade", "return"] as const;
export type WorkOrderKind = (typeof WORK_ORDER_KINDS)[number];

/** The states a work order moves through. */
export const WORK_ORDER_STATUSES = [
  "scheduled",
  "dispatched",
  "in_progress",
  "completed",
  "cancelled",
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

/**
 * The moves, and the states they are allowed from.
 *
 * `assign` is separate from `dispatch` on purpose: naming the engineer is
 * not the same as telling them to go. An operator can put a name on a job
 * on Monday and dispatch it on Tuesday when the engineer has the van.
 */
const TRANSITIONS: Record<
  string,
  { from: WorkOrderStatus[]; to: WorkOrderStatus }
> = {
  dispatch: { from: ["scheduled"], to: "dispatched" },
  start: { from: ["dispatched"], to: "in_progress" },
  complete: { from: ["dispatched", "in_progress"], to: "completed" },
  cancel: { from: ["scheduled", "dispatched", "in_progress"], to: "cancelled" },
};

/**
 * The moves that can be made from a given state.
 *
 * The page asks this so that the button offered is the button that works.
 * A button that is offered and then refused is worse than no button.
 */
export function availableMoves(status: string): string[] {
  return Object.entries(TRANSITIONS)
    .filter(([, move]) => move.from.includes(status as WorkOrderStatus))
    .map(([name]) => name);
}

/**
 * Is a move legal from where the order is now?
 */
export function canMove(status: string, move: string): boolean {
  const rule = TRANSITIONS[move];
  if (!rule) return false;
  return rule.from.includes(status as WorkOrderStatus);
}

export interface WorkOrderRow {
  id: string;
  reference: string;
  kind: string;
  priority: string;
  status: string;
  scheduledFor: Date | null;
  completedAt: Date | null;
  notes: string | null;
  createdAt: Date;
  customerId: string | null;
  customerName: string | null;
  customerAccount: string | null;
  customerPhone: string | null;
  subscriptionId: string | null;
  planName: string | null;
  siteName: string | null;
  assignedToId: string | null;
  assignedToName: string | null;
}

/**
 * The work orders, newest first, with the joins an operator needs.
 *
 * The joins are taken with the row rather than looked up afterwards: the
 * site is only reachable through the subscription, and a work order without
 * its site is a job that says where but not when or who.
 */
export async function listWorkOrders(
  session: StaffSession,
  filter?: { status?: string; mine?: boolean; customerId?: string },
): Promise<WorkOrderRow[]> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.technicianJob.findMany({
      where: {
        ...(filter?.status && filter.status !== "all"
          ? { status: filter.status }
          : {}),
        ...(filter?.customerId ? { customerId: filter.customerId } : {}),
        ...(filter?.mine ? { assignedToId: session.staffUserId } : {}),
      },
      orderBy: [{ status: "asc" }, { scheduledFor: "asc" }, { createdAt: "desc" }],
      take: 200,
      select: {
        id: true,
        reference: true,
        kind: true,
        priority: true,
        status: true,
        scheduledFor: true,
        completedAt: true,
        notes: true,
        createdAt: true,
        customerId: true,
        subscriptionId: true,
        assignedToId: true,
        customer: { select: { fullName: true, accountNumber: true, phone: true } },
        subscription: {
          select: {
            plan: { select: { name: true } },
            site: { select: { name: true } },
          },
        },
        assignedTo: { select: { fullName: true } },
      },
    }),
  );

  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    kind: row.kind,
    priority: row.priority,
    status: row.status,
    scheduledFor: row.scheduledFor,
    completedAt: row.completedAt,
    notes: row.notes,
    createdAt: row.createdAt,
    customerId: row.customerId,
    customerName: row.customer?.fullName ?? null,
    customerAccount: row.customer?.accountNumber ?? null,
    customerPhone: row.customer?.phone ?? null,
    subscriptionId: row.subscriptionId,
    planName: row.subscription?.plan.name ?? null,
    siteName: row.subscription?.site?.name ?? null,
    assignedToId: row.assignedToId,
    assignedToName: row.assignedTo?.fullName ?? null,
  }));
}

/**
 * The people a work order can be given to.
 *
 * Every active staff member, not only the technicians: on a small ISP the
 * manager is the one who goes out, and a list with one name on it is a list
 * that cannot be used.
 */
export async function listAssignableStaff(
  session: StaffSession,
): Promise<Array<{ id: string; fullName: string; role: string }>> {
  return withTenant(session.tenantId, (tx) =>
    tx.staffUser.findMany({
      where: { tenantId: session.tenantId, status: "active" },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, role: true },
    }),
  );
}

/**
 * The subscribers a work order can be raised against.
 *
 * A work order is always against a subscriber — that is what makes it
 * checkable afterwards. The site comes from the subscription, so picking
 * the subscriber picks the place.
 */
export async function listWorkOrderTargets(
  session: StaffSession,
): Promise<
  Array<{
    customerId: string;
    customerName: string;
    accountNumber: string;
    phone: string | null;
    subscriptionId: string;
    planName: string;
    siteName: string | null;
  }>
> {
  const subs = await withTenant(session.tenantId, (tx) =>
    tx.subscription.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        customerId: true,
        customer: { select: { fullName: true, accountNumber: true, phone: true } },
        plan: { select: { name: true } },
        site: { select: { name: true } },
      },
    }),
  );

  return subs.map((sub) => ({
    customerId: sub.customerId,
    customerName: sub.customer.fullName,
    accountNumber: sub.customer.accountNumber,
    phone: sub.customer.phone ?? null,
    subscriptionId: sub.id,
    planName: sub.plan.name,
    siteName: sub.site?.name ?? null,
  }));
}

/**
 * The next work order reference for this tenant.
 *
 * Sequential and human-readable, because a reference is quoted over the
 * phone to a technician. The number is the highest one already issued, so
 * the sequence has no holes to explain.
 */
export async function nextWorkOrderReference(
  tx: TenantClient,
  tenantId: string,
): Promise<string> {
  const last = await tx.technicianJob.findFirst({
    where: { tenantId, reference: { startsWith: "WO-" } },
    orderBy: { reference: "desc" },
    select: { reference: true },
  });

  const lastNumber = last
    ? Number.parseInt(last.reference.replace("WO-", ""), 10)
    : 0;

  return `WO-${String((Number.isFinite(lastNumber) ? lastNumber : 0) + 1).padStart(5, "0")}`;
}

/**
 * The work order counts, for the strip at the top of the page.
 */
export async function workOrderCounts(
  session: StaffSession,
): Promise<Record<string, number>> {
  return withTenant(session.tenantId, async (tx) => {
    const grouped = await tx.technicianJob.groupBy({
      by: ["status"],
      where: { tenantId: session.tenantId },
      _count: { _all: true },
    });

    const counts: Record<string, number> = {
      scheduled: 0,
      dispatched: 0,
      in_progress: 0,
      completed: 0,
      cancelled: 0,
    };
    for (const row of grouped) counts[row.status] = row._count._all;

    return counts;
  });
}
