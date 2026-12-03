/**
 * Expiring trials.
 *
 * WHAT THIS DOES
 *
 * Finds the trials that have run out and ends them. There are two endings
 * and they are different:
 *
 *   convert   the trial rolls onto the paid plan, and the first payment
 *             is collected by STK push. The subscription goes to "pending"
 *             until the money arrives, so a failed push does not grant
 *             free service.
 *
 *   suspend   the trial is over and no payment came, so access is
 *             withdrawn and the subscription is marked expired.
 *
 * WHY IT IS A MODULE AND NOT A ROUTE
 *
 * Because there are two ways in, and they must behave identically:
 *
 *   1. The recurring job, which runs every hour and ends the trials that
 *      have run out without anybody noticing.
 *   2. The route, which an operator presses to check a specific tenant
 *      right now.
 *
 * If the two disagreed about what a conversion does, then a trial
 * converted by the job and a trial converted by the button would be
 * different events, and only one of them would have collected the
 * money.
 *
 * WHY THE SUSPENSION DISCONNECTS THE SESSION
 *
 * Because removing the RADIUS reply attributes only stops the NEXT
 * login. A customer on a free trial who simply never reconnects stays
 * on the free trial indefinitely, and the trial becomes a free service.
 * The session has to be actively withdrawn.
 *
 * That withdrawal is a queued job, not a direct call, because it talks
 * to the routers and that can take time and can fail. Queuing it means
 * the trial ends on time and the disconnection is retried until it
 * succeeds.
 */

import { withTenant, type TenantClient } from "../db";
import { evaluateTrial } from "./trial";

export interface TrialExpiryResult {
  /** The trials that were moved onto the paid plan. */
  converted: string[];
  /** The trials that were suspended. */
  suspended: string[];
  /** The trials that were looked at and left alone. */
  skipped: number;
}

/**
 * End the trials that have run out.
 *
 * One transaction per tenant, so a failure part-way through does not
 * leave half the trials converted and half suspended.
 */
export async function expireTrials(
  tenantId: string,
  now: Date = new Date(),
): Promise<TrialExpiryResult> {
  return withTenant(tenantId, async (tx) =>
    expireTrialsOnce(tx, tenantId, now),
  );
}

/**
 * The transaction body.
 */
async function expireTrialsOnce(
  tx: TenantClient,
  tenantId: string,
  now: Date,
): Promise<TrialExpiryResult> {
  const candidates = await tx.subscription.findMany({
    where: {
      tenantId,
      isTrial: true,
      trialConvertedAt: null,
      status: { in: ["active", "grace", "pending"] },
    },
    include: { customer: true, plan: true },
  });

  const converted: string[] = [];
  const suspended: string[] = [];
  let skipped = 0;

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
      skipped += 1;
      continue;
    }

    if (outcome.action === "convert") {
      // Queue the first payment. The subscription stays pending until the
      // payment settles, so a failed STK push does not grant free service.
      await tx.paymentIntent.create({
        data: {
          tenantId,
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
          tenantId,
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
          payload: {
            subscriptionId: sub.id,
            reason: outcome.reason,
            expectedPeriodEnd: sub.currentPeriodEnd.toISOString(),
          },
          idempotencyKey: `trial-suspend:${sub.id}`,
          tenantId,
        },
      });

      suspended.push(sub.id);
    }
  }

  return { converted, suspended, skipped };
}
