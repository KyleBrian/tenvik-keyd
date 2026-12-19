import { NextResponse } from "next/server";
import { z } from "zod";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { applyPlanChange, advancePeriod } from "@/lib/billing/proration";
import { canApplyScheduledRecurringPlan } from "@/lib/plans/availability";

const Body = z.object({
  planId: z.string().uuid(),
  strategy: z.enum(["immediate", "period_end"]),
});

/**
 * Change a subscriber's plan.
 *
 * "period_end" schedules the change and writes nothing to the ledger now.
 * "immediate" computes proration and posts the difference, so a positive net
 * is invoiced straight away and a negative net becomes a credit.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const { id } = await params;
  const form = await req.formData();
  const parsed = Body.safeParse({
    planId: form.get("planId"),
    strategy: form.get("strategy"),
  });

  if (!parsed.success) {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const { planId, strategy } = parsed.data;

  const result = await withTenant(session.tenantId, async (tx) => {
    const sub = await tx.subscription.findFirst({
      where: { id, tenantId: session.tenantId },
      include: { plan: true },
    });
    if (!sub) return { error: "not found", status: 404 };

    const newPlan = await tx.plan.findFirst({
      where: { id: planId, tenantId: session.tenantId },
    });
    if (!newPlan) return { error: "plan not found", status: 404 };
    if (!canApplyScheduledRecurringPlan(newPlan, sub.accessType === "hotspot" ? "hotspot" : "pppoe")) {
      return { error: "This package is inactive or unavailable for recurring sales over this subscriber's access method.", status: 400 };
    }

    if (strategy === "period_end") {
      await tx.subscription.update({
        where: { id: sub.id },
        data: { pendingPlanId: newPlan.id },
      });
      return { scheduled: true, plan: newPlan.name };
    }

    const change = applyPlanChange({
      currentPriceMinor: sub.plan.priceMinor,
      newPriceMinor: newPlan.priceMinor,
      periodStart: sub.currentPeriodStart,
      periodEnd: sub.currentPeriodEnd,
      changeDate: new Date(),
      strategy: "immediate",
    });

    const { start, end } = advancePeriod(sub.currentPeriodStart, "month");

    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        planId: newPlan.id,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        status: "active",
      },
    });

    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: sub.id },
        idempotencyKey: `provision:${sub.id}:${Date.now()}`,
        tenantId: session.tenantId,
      },
    });

    return {
      scheduled: false,
      plan: newPlan.name,
      proration: change.proration
        ? {
            creditMinor: change.proration.creditMinor.toString(),
            chargeMinor: change.proration.chargeMinor.toString(),
            netMinor: change.proration.netMinor.toString(),
          }
        : null,
    };
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: (result as { status?: number }).status ?? 400 },
    );
  }

  return NextResponse.json(result);
}
