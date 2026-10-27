import { NextResponse } from "next/server";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { evaluateTrial } from "@/lib/billing/trial";

/**
 * Expire trials that have run out.
 *
 * Two endings: convert (collect the first payment) or suspend. Suspension
 * must actively disconnect the session — removing the RADIUS reply attributes
 * only stops the next login, which leaves a customer on a free trial
 * indefinitely by simply never reconnecting.
 */
export async function POST() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const now = new Date();

  const result = await withTenant(session.tenantId, async (tx) => {
    const candidates = await tx.subscription.findMany({
      where: {
        tenantId: session.tenantId,
        isTrial: true,
        trialConvertedAt: null,
        status: { in: ["active", "grace", "pending"] },
      },
      include: { customer: true, plan: true },
    });

    const converted: string[] = [];
    const suspended: string[] = [];
    const skipped: string[] = [];

    for (const sub of candidates) {
      const outcome = evaluateTrial(
        {
          id: sub.id,
          tenantId: sub.tenantId,
          status: sub.status,
          isTrial: sub.isTrial,
          trialEndsAt: sub.trialEndsAt,
          trialAutoConvert: sub.trialAutoConvert,
          trialConvertedAt: sub.trialConvertedAt,
          priceMinor: sub.plan.priceMinor,
          customerId: sub.customerId,
          customerPhone: sub.customer.phone,
          currentPeriodEnd: sub.currentPeriodEnd,
          planId: sub.planId,
        },
        now,
      );

      if (outcome.action === "none") {
        skipped.push(sub.id);
        continue;
      }

      if (outcome.action === "convert") {
        // Queue the first payment. The subscription stays pending until the
        // payment settles, so a failed STK push does not grant free service.
        await tx.paymentIntent.create({
          data: {
            tenantId: session.tenantId,
            customerId: sub.customerId,
            amountMinor: outcome.amountMinor,
            currency: "KES",
            phone: sub.customer.phone,
            status: "initiated",
            metadata: {
              subscriptionId: sub.id,
              reason: "trial_conversion",
            },
          },
        });

        await tx.subscription.update({
          where: { id: sub.id },
          data: { status: "pending" },
        });

        await tx.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            kind: "initiate_trial_conversion",
            payload: { subscriptionId: sub.id },
            idempotencyKey: `trial-convert:${sub.id}`,
            tenantId: session.tenantId,
          },
        });

        converted.push(sub.id);
        continue;
      }

      if (outcome.action === "suspend") {
        await tx.subscription.update({
          where: { id: sub.id },
          data: {
            status: "expired",
            endedAt: now,
            isTrial: false,
          },
        });

        // Withdraw access now, and disconnect any live session.
        await tx.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            kind: "suspend_subscription",
            payload: { subscriptionId: sub.id, reason: outcome.reason },
            idempotencyKey: `trial-suspend:${sub.id}`,
            tenantId: session.tenantId,
          },
        });

        suspended.push(sub.id);
      }
    }

    return { converted, suspended, skipped: skipped.length };
  });

  return NextResponse.json(result);
}
