/**
 * Move a work order along.
 *
 * The moves are the ones declared in lib/work-orders.ts, and the route
 * refuses anything else. The refusal is not pedantry: a work order that
 * could be moved out of "completed" would mean the platform could rewrite
 * the fact that a visit happened, and the visit is the thing the whole
 * record exists to record.
 *
 * THE CLOSE OF THE LOOP
 *
 * Completing an INSTALL writes the date the service went live onto the
 * subscription. That column exists to answer "how long have we had this
 * customer", and `created_at` cannot answer it — a subscriber can be created
 * on Monday and installed on Wednesday. Without this write, the work order
 * is a piece of paper: the engineer went out, the customer went live, and
 * the subscriber's record does not know.
 */

import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { auditContext, writeAudit } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { canMove, availableMoves } from "@/lib/work-orders";

export const dynamic = "force-dynamic";

const ActionBody = z.object({
  action: z.string().trim().min(1),
  /** The engineer, for the assign action. */
  assignedToId: z.string().uuid().optional(),
  /** What the technician wrote down. */
  notes: z.string().trim().max(2000).optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const parsed = ActionBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return json(
      { error: `${issue.path.join(".")}: ${issue.message}` },
      { status: 400 },
    );
  }

  const { action, assignedToId, notes } = parsed.data;
  const tenantId = auth.session.tenantId;
  const actor = auditContext(auth.session, request);

  const result = await withTenant(tenantId, async (tx) => {
    const job = await tx.technicianJob.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        reference: true,
        kind: true,
        status: true,
        subscriptionId: true,
        assignedToId: true,
        customer: { select: { fullName: true } },
      },
    });

    if (!job) {
      return { error: "No such work order.", status: 404, body: null };
    }

    // ASSIGN.
    //
    // Naming the engineer is not the same as dispatching them, so assign
    // does not change the state. It can happen at any point in the job's
    // life, including after dispatch.
    if (action === "assign") {
      if (!assignedToId) {
        return {
          error: "Pass the person to assign the work to.",
          status: 400,
          body: null,
        };
      }

      const assignee = await tx.staffUser.findFirst({
        where: { id: assignedToId, tenantId, status: "active" },
        select: { id: true, fullName: true },
      });
      if (!assignee) {
        return {
          error: "That person is not an active member of staff.",
          status: 400,
          body: null,
        };
      }

      const updated = await tx.technicianJob.update({
        where: { id: job.id },
        data: {
          assignedToId: assignee.id,
          ...(notes ? { notes } : {}),
        },
        select: { id: true, reference: true, status: true },
      });

      await writeAudit(tx, actor, "technician_job.assigned", "technician_job", job.id, {
        before: { assignedToId: job.assignedToId },
        after: { assignedToId: assignee.id, assignedToName: assignee.fullName },
      });

      return {
        error: null,
        status: 200,
        body: {
          ok: true,
          id: updated.id,
          reference: updated.reference,
          status: updated.status,
          detail: `${assignee.fullName} is on work order ${updated.reference}.`,
        },
      };
    }

    // The moves that change the state.
    if (!canMove(job.status, action)) {
      return {
        error:
          `A work order that is ${job.status.replace(/_/g, " ")} cannot be ` +
          `${action === "complete" ? "completed" : action + "d"}. ` +
          `From here it can be: ${availableMoves(job.status).join(", ") || "nothing"}.`,
        status: 400,
        body: null,
      };
    }

    const nextStatus =
      action === "dispatch"
        ? "dispatched"
        : action === "start"
          ? "in_progress"
          : action === "complete"
            ? "completed"
            : "cancelled";

    const completedAt = nextStatus === "completed" ? new Date() : null;

    const updated = await tx.technicianJob.update({
      where: { id: job.id },
      data: {
        status: nextStatus,
        completedAt,
        ...(notes ? { notes } : {}),
      },
      select: { id: true, reference: true, status: true },
    });

    // The close of the loop: an install that is finished is the day the
    // service went live, and the subscription is where that is recorded.
    if (nextStatus === "completed" && job.kind === "install" && job.subscriptionId) {
      await tx.subscription.update({
        where: { id: job.subscriptionId },
        data: { installedAt: completedAt ?? new Date() },
      });
    }

    await writeAudit(
      tx,
      actor,
      nextStatus === "completed"
        ? "technician_job.completed"
        : nextStatus === "cancelled"
          ? "technician_job.cancelled"
          : nextStatus === "dispatched"
            ? "technician_job.dispatched"
            : "technician_job.started",
      "technician_job",
      job.id,
      {
        before: { status: job.status },
        after: {
          status: nextStatus,
          completedAt: completedAt?.toISOString() ?? null,
          installedAt:
            nextStatus === "completed" && job.kind === "install"
              ? completedAt?.toISOString()
              : null,
        },
      },
    );

    return {
      error: null,
      status: 200,
      body: {
        ok: true,
        id: updated.id,
        reference: updated.reference,
        status: updated.status,
        detail:
          nextStatus === "completed"
            ? `Work order ${updated.reference} is closed. The visit is on ${job.customer?.fullName ?? "the subscriber"}'s record.`
            : `Work order ${updated.reference} is now ${nextStatus.replace(/_/g, " ")}.`,
      },
    };
  });

  if (result.error) {
    return json({ error: result.error }, { status: result.status });
  }

  return json(result.body);
}
