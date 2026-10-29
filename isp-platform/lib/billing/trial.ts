/**
 * Free trial lifecycle.
 *
 * A trial is a real subscription with real connectivity, not a flag. The
 * subscriber gets a restricted RADIUS profile immediately, and the trial ends
 * on a fixed date.
 *
 * Two endings, both handled here:
 *
 *   auto-convert  the operator collects the first payment by STK push when
 *                 the trial ends, and the subscription rolls onto the paid
 *                 plan if the payment settles.
 *   suspend       the customer was not converted, so access is withdrawn and
 *                 the subscription moves to "expired".
 *
 * The suspension must actively disconnect the session. Removing the RADIUS
 * reply attributes only stops the NEXT login, which leaves a customer on a
 * free trial indefinitely by never reconnecting. That is the single most
 * common way a "trial" becomes a free service.
 */

export const TRIAL_DAYS = 14;

export type TrialOutcome =
  | { action: "none"; reason: string }
  | { action: "convert"; subscriptionId: string; amountMinor: bigint }
  | { action: "suspend"; subscriptionId: string; reason: string };

export interface TrialCandidate {
  id: string;
  tenantId: string;
  status: string;
  isTrial: boolean;
  trialEndsAt: Date | null;
  trialAutoConvert: boolean;
  trialConvertedAt: Date | null;
  priceMinor: bigint;
  customerId: string;
  customerPhone: string | null;
  currentPeriodEnd: Date;
  planId: string;
}

/**
 * Decide what happens to one trial subscription.
 *
 * Kept pure so the policy can be tested without a database or a payment
 * provider.
 */
export function evaluateTrial(
  sub: TrialCandidate,
  now: Date = new Date(),
): TrialOutcome {
  if (!sub.isTrial) {
    return { action: "none", reason: "not a trial" };
  }

  if (sub.trialConvertedAt) {
    return { action: "none", reason: "already converted" };
  }

  if (sub.status === "cancelled" || sub.status === "terminated") {
    return { action: "none", reason: "subscription ended" };
  }

  if (!sub.trialEndsAt) {
    return { action: "none", reason: "no trial end date" };
  }

  if (sub.trialEndsAt > now) {
    return {
      action: "none",
      reason: `trial runs until ${sub.trialEndsAt.toISOString()}`,
    };
  }

  // Past the trial end date.
  if (sub.trialAutoConvert) {
    if (!sub.customerPhone) {
      // Cannot charge without a phone number. Suspend rather than granting
      // an indefinite free extension.
      return {
        action: "suspend",
        subscriptionId: sub.id,
        reason: "trial ended and no phone number on file for auto-convert",
      };
    }
    return {
      action: "convert",
      subscriptionId: sub.id,
      amountMinor: sub.priceMinor,
    };
  }

  return {
    action: "suspend",
    subscriptionId: sub.id,
    reason: "trial ended without conversion",
  };
}

/** Trial end date for a subscription created now. */
export function trialEndDate(
  start: Date = new Date(),
  days: number = TRIAL_DAYS,
): Date {
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
}

/** Days remaining in a trial. Negative once it has expired. */
export function trialDaysRemaining(
  endsAt: Date,
  now: Date = new Date(),
): number {
  const ms = endsAt.getTime() - now.getTime();
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/**
 * Subscription status after a trial ends.
 *
 * "expired" rather than "suspended" for the non-convert path: expired means
 * the service period ran out, which is what actually happened. "suspended" is
 * an administrative action, reserved for arrears and manual blocks.
 */
export function statusAfterTrialEnd(
  sub: TrialCandidate,
  now: Date = new Date(),
): string {
  if (!sub.trialEndsAt || sub.trialEndsAt > now) return sub.status;
  return sub.trialAutoConvert ? "pending" : "expired";
}

/**
 * The RADIUS group a trial uses.
 *
 * Trials get their own group rather than the paid plan's group, so the
 * restricted speed and data cap are enforced by the RADIUS profile itself
 * rather than by application logic that can be bypassed.
 */
export function trialRadiusGroup(baseGroup?: string | null): string {
  return baseGroup ? `trial-${baseGroup}` : "trial";
}

/**
 * A copy suitable for a customer-facing message.
 */
export function trialMessage(endsAt: Date, now: Date = new Date()): string {
  const days = trialDaysRemaining(endsAt, now);
  if (days > 0) {
    return `Your free trial ends in ${days} day${days === 1 ? "" : "s"}.`;
  }
  if (days === 0) {
    return "Your free trial ends today.";
  }
  return "Your free trial has ended. Please subscribe to continue.";
}
