/**
 * Raise a work order.
 *
 * A work order is a job for a technician against a subscriber, so it cannot
 * be raised without both. The subscription is what ties the visit to a
 * package and a site; without it the order says "go somewhere" and nobody
 * can check afterwards that the package was actually changed.
 *
 * The reference is written by the platform and not by the operator: it is
 * quoted over the phone, so it has to be unique and it has to be something
 * that can be found again by typing it in.
 */

import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { auditContext, writeAudit } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  WORK_ORDER_KINDS,
  WORK_ORDER_PRIORITIES,
  nextWorkOrderReference,
} from "@/lib/work-orders";

export const dynamic = "force-dynamic";

const CreateBody = z.object({
  customerId: z.string().uuid(),
  subscriptionId: z.string().uuid(),
  kind: z.enum(WORK_ORDER_KINDS),
  priority: z.enum(WORK_ORDER_PRIORITIES).default("normal"),
  /** An ISO date, or empty for "not scheduled yet". */
  scheduledFor: z.string().trim().optional(),
  notes: z.string().trim().max(2000).optional(),
  assignedToId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const parsed = CreateBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return json(
      { error: `${issue.path.join(".")}: ${issue.message}` },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const tenantId = auth.session.tenantId;
  const actor = auditContext(auth.session, request);

  const scheduledFor = input.scheduledFor
    ? new Date(input.scheduledFor)
    : null;

  if (scheduledFor && Number.isNaN(scheduledFor.getTime())) {
    return json({ error: "The scheduled date is not a date." }, { status: 400 });
  }

  const created = await withTenant(tenantId, async (tx) => {
    // The subscription has to belong to this customer and this tenant. The
    // check is explicit because the error matters: an order raised against
    // the wrong subscriber is one that gets sent to the wrong house.
    const subscription = await tx.subscription.findFirst({
      where: { id: input.subscriptionId, customerId: input.customerId, tenantId },
      select: {
        id: true,
        customerId: true,
        plan: { select: { name: true } },
        site: { select: { name: true } },
      },
    });

    if (!subscription) {
      return { error: "That subscriber was not found.", job: null };
    }

    if (input.assignedToId) {
      const assignee = await tx.staffUser.findFirst({
        where: { id: input.assignedToId, tenantId, status: "active" },
        select: { id: true },
      });
      if (!assignee) {
        return {
          error: "That person is not an active member of staff.",
          job: null,
        };
      }
    }

    const reference = await nextWorkOrderReference(tx, tenantId);

    const job = await tx.technicianJob.create({
      data: {
        tenantId,
        reference,
        customerId: input.customerId,
        subscriptionId: input.subscriptionId,
        assignedToId: input.assignedToId ?? null,
        kind: input.kind,
        priority: input.priority,
        status: "scheduled",
        scheduledFor,
        notes: input.notes ?? null,
      },
      select: {
        id: true,
        reference: true,
        kind: true,
        status: true,
        scheduledFor: true,
        customer: { select: { fullName: true } },
        subscription: {
          select: { plan: { select: { name: true } }, site: { select: { name: true } } },
        },
      },
    });

    await writeAudit(tx, actor, "technician_job.created", "technician_job", job.id, {
      after: {
        reference: job.reference,
        kind: job.kind,
        priority: input.priority,
        scheduledFor: scheduledFor?.toISOString() ?? null,
        assignedToId: input.assignedToId ?? null,
        notes: input.notes ?? null,
      },
    });

    return { error: null, job };
  });

  if (created.error) {
    return json({ error: created.error }, { status: 404 });
  }

  const job = created.job!;

  return json(
    {
      ok: true,
      id: job.id,
      reference: job.reference,
      status: job.status,
      detail:
        `Work order ${job.reference} raised for ${job.customer?.fullName ?? "the subscriber"}` +
        (job.subscription?.site?.name ? ` at ${job.subscription.site.name}` : "") +
        ` — ${job.subscription?.plan.name ?? "no package"}, ${job.kind}.`,
    },
    { status: 201 },
  );
}
