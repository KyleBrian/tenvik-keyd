import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/lib/db";
import { portalApiSession } from "@/lib/portal/session";
import { applyPlanChange } from "@/lib/billing/proration";

const Body = z.object({
  planId: z.string().uuid(),
  strategy: z.enum(["immediate", "period_end"]),
});

export async function POST(req: Request) {
  const session = await portalApiSession();
  if (!session) return NextResponse.redirect(new URL("/portal/login", req.url));

  const form = await req.formData();
  const parsed = Body.safeParse({
    planId: form.get("planId"),
    strategy: form.get("strategy"),
  });
  if (!parsed.success) {
    return NextResponse.redirect(new URL("/portal/plan?error=invalid", req.url));
  }

  const result = await withTenant(session.tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { tenantId: session.tenantId, customerId: session.customerId },
      include: { plan: true },
      orderBy: { createdAt: "desc" },
    });
    const nextPlan = await tx.plan.findFirst({
      where: { id: parsed.data.planId, tenantId: session.tenantId, isActive: true },
    });
    if (!subscription || !nextPlan) return { error: "not-found" as const };
    if (subscription.planId === nextPlan.id) return { error: "same-plan" as const };

    if (parsed.data.strategy === "period_end") {
      await tx.subscription.update({
        where: { id: subscription.id },
        data: { pendingPlanId: nextPlan.id },
      });
      return { ok: true as const, strategy: "period_end" as const, planName: nextPlan.name };
    }

    const change = applyPlanChange({
      currentPriceMinor: subscription.plan.priceMinor,
      newPriceMinor: nextPlan.priceMinor,
      periodStart: subscription.currentPeriodStart,
      periodEnd: subscription.currentPeriodEnd,
      changeDate: new Date(),
      strategy: "immediate",
    });

    await tx.subscription.update({
      where: { id: subscription.id },
      data: { planId: nextPlan.id, pendingPlanId: null },
    });
    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: subscription.id, source: "customer_portal" },
        idempotencyKey: `portal-plan:${subscription.id}:${nextPlan.id}:${Date.now()}`,
        tenantId: session.tenantId,
      },
    });

    return {
      ok: true as const,
      strategy: "immediate" as const,
      planName: nextPlan.name,
      netMinor: change.proration?.netMinor.toString() ?? "0",
    };
  });

  const destination = new URL("/portal/plan", req.url);
  destination.searchParams.set("result", "1");
  if ("error" in result) destination.searchParams.set("error", result.error);
  else destination.searchParams.set("plan", result.planName);
  return NextResponse.redirect(destination);
}
