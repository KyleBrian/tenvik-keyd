/**
 * The life of a subscriber.
 *
 * WHY THIS IS A MODULE AND NOT A ROUTE
 * ------------------------------------
 * Pausing, resuming and extending are not things only the console can do.
 * The billing engine suspends for non-payment. The worker releases a
 * service after a payment. A payment callback activates an account. The
 * console pauses a line while the customer is away.
 *
 * If the rules for those live in a route handler, then the third caller
 * gets them wrong — and the third caller is the one that un-pauses a
 * customer the operator deliberately paused.
 *
 * So the rules live here, and every caller goes through them.
 *
 * THE ONE RULE THAT MATTERS MOST
 * -------------------------------
 * **A payment does not undo an operator's pause.**
 *
 * A customer who is paused for a holiday should stay paused when they pay
 * their bill early, or when the billing engine nudges them. The pause is
 * the operator's decision and the operator's decision outranks the money.
 *
 * A payment DOES undo a suspension the platform made for non-payment —
 * that is the whole point of paying.
 *
 * The two are told apart by `suspendReason`. That is what the column is
 * for: "suspended" on its own does not say whether to chase the customer
 * or go and look at a router.
 */

import type { TenantClient } from "@/lib/db";

/**
 * Why a subscription is not in service.
 */
export const SUSPEND_REASON = {
  /** The operator paused it. A payment does not undo this. */
  operatorPause: "operator_pause",
  /** A payment failed, or the bill went unpaid. A payment undoes this. */
  payment: "payment",
  /** The service was withdrawn after a dunning escalation. */
  dunning: "dunning",
  /** Suspended for a reason somebody recorded by hand. */
  manual: "manual",
} as const;

export type SuspendReason = (typeof SUSPEND_REASON)[keyof typeof SUSPEND_REASON];

/** Only an explicit operator pause can be resumed from the subscriber screen. */
export function canResumeSubscription(status: string, suspendReason: string | null): boolean {
  return status === "suspended" && suspendReason === SUSPEND_REASON.operatorPause;
}

/**
 * Does a payment clear this suspension?
 *
 * Only a suspension the platform made on the customer's behalf is cleared
 * by money. An operator's pause is not.
 */
export function paymentClearsSuspension(reason: string | null): boolean {
  if (reason === SUSPEND_REASON.operatorPause) return false;
  if (reason === SUSPEND_REASON.dunning) return false;
  // A payment failure, or a suspension with no recorded reason at all
  // (the old behaviour, before the column existed).
  return true;
}

/**
 * Pause a subscription.
 *
 * The service is not taken away here — the network job does that, and it
 * can fail honestly. This records the decision and the reason for it, so
 * that every other surface can agree about what happened.
 */
export async function pauseSubscription(
  tx: TenantClient,
  input: {
    subscriptionId: string;
    tenantId: string;
    reason?: string | null;
    /** What the operator typed, kept for the audit trail. */
    note?: string | null;
  },
): Promise<{ ok: boolean; status: string }> {
  const subscription = await tx.subscription.findFirst({
    where: { id: input.subscriptionId, tenantId: input.tenantId },
    select: { id: true, status: true },
  });

  if (!subscription) {
    throw new Error(
      `Subscription ${input.subscriptionId} was not found for tenant ${input.tenantId}`,
    );
  }

  await tx.subscription.update({
    where: { id: subscription.id },
    data: {
      status: "suspended",
      suspendReason: input.reason ?? SUSPEND_REASON.operatorPause,
    },
  });

  return { ok: true, status: "suspended" };
}

/**
 * Resume a subscription.
 *
 * The period is NOT extended by this. Resuming puts somebody back on
 * service; extending is a separate decision about what they owe. Mixing
 * them is how a customer ends up with a free month nobody decided to give.
 */
export async function resumeSubscription(
  tx: TenantClient,
  input: { subscriptionId: string; tenantId: string },
): Promise<{ ok: boolean; status: string }> {
  const subscription = await tx.subscription.findFirst({
    where: { id: input.subscriptionId, tenantId: input.tenantId },
    select: { id: true, status: true, suspendReason: true },
  });

  if (!subscription) {
    throw new Error(
      `Subscription ${input.subscriptionId} was not found for tenant ${input.tenantId}`,
    );
  }

  if (!canResumeSubscription(subscription.status, subscription.suspendReason)) {
    return { ok: false, status: subscription.status };
  }

  await tx.subscription.update({
    where: { id: subscription.id },
    data: {
      status: "active",
      suspendReason: null,
      endedAt: null,
    },
  });

  return { ok: true, status: "active" };
}

/**
 * Extend the paid period by a number of days.
 *
 * This is the "give them a few more days" lever, and it is deliberately
 * separate from pausing. An operator who owes money and asks for more time
 * is asking for a longer paid period, not for the service to be taken
 * away — and the two are different levers with different consequences for
 * the bill.
 *
 * The cycle anchor moves with it, so the next invoice lands on the same
 * day of the month it would have landed on. Extending the end of the
 * period without moving the anchor would drag the billing date forward a
 * few days every time an operator was generous.
 */
export async function extendSubscription(
  tx: TenantClient,
  input: { subscriptionId: string; tenantId: string; days: number },
): Promise<{
  ok: boolean;
  currentPeriodEnd: Date;
  days: number;
}> {
  const subscription = await tx.subscription.findFirst({
    where: { id: input.subscriptionId, tenantId: input.tenantId },
    select: {
      id: true,
      currentPeriodEnd: true,
      currentPeriodStart: true,
      cycleAnchor: true,
    },
  });

  if (!subscription) {
    throw new Error(
      `Subscription ${input.subscriptionId} was not found for tenant ${input.tenantId}`,
    );
  }

  if (!Number.isInteger(input.days) || input.days === 0) {
    throw new Error("An extension must be a whole number of days");
  }

  const DAY = 86400000;
  const extendedEnd = new Date(
    subscription.currentPeriodEnd.getTime() + input.days * DAY,
  );

  // The anchor is the day of the month the cycle is measured from. Moving
  // it by the same number of days keeps the billing date where it was.
  const movedAnchor = new Date(
    subscription.cycleAnchor.getTime() + input.days * DAY,
  );

  await tx.subscription.update({
    where: { id: subscription.id },
    data: {
      currentPeriodEnd: extendedEnd,
      cycleAnchor: movedAnchor,
    },
  });

  return {
    ok: true,
    currentPeriodEnd: extendedEnd,
    days: input.days,
  };
}

/**
 * Cancel a subscription.
 *
 * Cancellation ends the service but keeps the customer, their invoices and
 * their payment history. Deleting a subscriber is a different decision —
 * see the delete route — and it is the one that destroys evidence.
 */
export async function cancelSubscription(
  tx: TenantClient,
  input: {
    subscriptionId: string;
    tenantId: string;
    reason?: string | null;
  },
): Promise<{ ok: boolean; status: string }> {
  const subscription = await tx.subscription.findFirst({
    where: { id: input.subscriptionId, tenantId: input.tenantId },
    select: { id: true },
  });

  if (!subscription) {
    throw new Error(
      `Subscription ${input.subscriptionId} was not found for tenant ${input.tenantId}`,
    );
  }

  await tx.subscription.update({
    where: { id: subscription.id },
    data: {
      status: "cancelled",
      endedAt: new Date(),
      suspendReason: input.reason ?? SUSPEND_REASON.manual,
      autoRenew: false,
    },
  });

  return { ok: true, status: "cancelled" };
}
