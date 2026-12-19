import { z } from "zod";
import { withTenant } from "@/lib/db";
import { portalApiSession } from "@/lib/portal/session";
import { applyPlanChange } from "@/lib/billing/proration";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { audit } from "@/lib/audit";
import { seeOther } from "@/lib/http";
import { canCreateRecurringSubscription } from "@/lib/plans/availability";

const Body = z.object({
  planId: z.string().uuid(),
  strategy: z.enum(["immediate", "period_end"]),
});

/**
 * What a plan change can come back with.
 *
 * The type is written out instead of inferred. Inferred, TypeScript
 * normalises a union of object literals by handing every member the other
 * members' properties as optional-undefined, so the success branches end up
 * declaring `error?: undefined`. An `in` check cannot rule out a property
 * that is declared optional, and `result.error` stays
 * `"not-found" | "same-plan" | undefined` — which is not a string, and does
 * not fit a query parameter.
 *
 * Declared, the union has no such optional members: `"error" in result`
 * narrows to the failure branch and `result.error` is a plain string.
 */
type PlanChangeResult =
  | { error: "not-found" | "same-plan" }
  | { ok: true; strategy: "period_end"; planName: string }
  | { ok: true; strategy: "immediate"; planName: string; netMinor: string }
  | {
      ok: true;
      strategy: "immediate";
      planName: string;
      netMinor: string;
      /** The payment that has to be settled before the change takes effect. */
      paymentRequired: true;
      paymentId: string;
    };

export async function POST(req: Request) {
  const session = await portalApiSession();
  if (!session) return seeOther(new URL("/portal/login", req.url));

  const limited = await limit(req, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const form = await req.formData();
  const parsed = Body.safeParse({
    planId: form.get("planId"),
    strategy: form.get("strategy"),
  });
  if (!parsed.success) {
    return seeOther(new URL("/portal/plan?error=invalid", req.url));
  }

  const result = await withTenant<PlanChangeResult>(
    session.tenantId,
    async (tx): Promise<PlanChangeResult> => {
      const subscription = await tx.subscription.findFirst({
        where: { tenantId: session.tenantId, customerId: session.customerId },
        include: { plan: true, customer: { select: { phone: true } } },
        orderBy: { createdAt: "desc" },
      });
      const nextPlan = await tx.plan.findFirst({
        where: { id: parsed.data.planId, tenantId: session.tenantId, isActive: true, recurringEnabled: true },
      });
      if (!subscription || !nextPlan) return { error: "not-found" as const };
      if (!canCreateRecurringSubscription(nextPlan, subscription.accessType === "hotspot" ? "hotspot" : "pppoe")) {
        return { error: "not-found" as const };
      }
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

      const net = change.proration?.netMinor ?? 0n;

      // AN UPGRADE IS NOT FREE.
      //
      // A customer who moves to a more expensive plan owes the difference
      // for the days they have already used. The change is applied only
      // once that money has arrived, which is why this creates a payment
      // intent and a job rather than changing the plan in place.
      //
      // The alternative — apply the upgrade and hope the customer pays —
      // is a platform where the fastest way to a bigger plan is to press
      // a button, and every upgrade becomes an unpaid invoice.
      //
      // A DOWNGRADE, and a change where the difference is zero, are
      // applied immediately. There is nothing to collect.
      if (net > 0n) {
        const payment = await tx.paymentIntent.create({
          data: {
            tenantId: session.tenantId,
            customerId: session.customerId,
            amountMinor: net,
            currency: "KES",
            phone: subscription.customer.phone,
            status: "initiated",
            metadata: {
              subscriptionId: subscription.id,
              reason: "plan_upgrade",
              planId: nextPlan.id,
            },
          },
          select: { id: true },
        });

        // The pending plan is recorded, so the upgrade is applied when
        // the payment settles rather than being lost if the customer
        // closes the tab.
        await tx.subscription.update({
          where: { id: subscription.id },
          data: { pendingPlanId: nextPlan.id },
        });

        await tx.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            kind: "initiate_trial_conversion",
            payload: {
              subscriptionId: subscription.id,
              paymentIntentId: payment.id,
              source: "customer_portal",
            },
            idempotencyKey: `portal-upgrade:${subscription.id}:${nextPlan.id}:${payment.id}`,
            tenantId: session.tenantId,
          },
        });

        return {
          ok: true as const,
          strategy: "immediate" as const,
          planName: nextPlan.name,
          netMinor: net.toString(),
          paymentRequired: true as const,
          paymentId: payment.id,
        };
      }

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
        netMinor: net.toString(),
      };
    },
  );

  // The audit row for a portal action has no staff actor — the customer
  // is not a staff member — so the context is written out rather than
  // built from a staff session.
  await audit(
    {
      tenantId: session.tenantId,
      actorIdentityId: null,
      actorStaffId: null,
      actorRole: "customer",
      ip: req.headers.get("x-forwarded-for") ?? null,
      userAgent: req.headers.get("user-agent") ?? null,
      requestId: null,
    },
    "subscription.plan_changed",
    "subscription",
    null,
    { after: { strategy: parsed.data.strategy } },
  );

  const destination = new URL("/portal/plan", req.url);
  destination.searchParams.set("result", "1");
  if ("error" in result) destination.searchParams.set("error", result.error);
  else {
    destination.searchParams.set("plan", result.planName);
    if ("paymentRequired" in result && result.paymentRequired) {
      destination.searchParams.set("payment", "required");
      destination.searchParams.set("amount", result.netMinor);
    }
  }
  return seeOther(destination);
}
