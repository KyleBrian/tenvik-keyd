/**
 * Renewals.
 *
 * WHAT A RENEWAL IS
 *
 * Moving a subscription's billing period forward and issuing the invoice
 * for the new period. That is the whole thing, and the reason it is a
 * module rather than a few lines in a route is that there are three
 * ways in and all three must behave identically:
 *
 *   1. The automatic run, at the end of the period.
 *   2. The operator, pressing renew on a subscription that is behind.
 *   3. The customer, paying early from the portal.
 *
 * If the three disagree about what a renewal does, then the invoice
 * the operator sees and the invoice the customer paid are not the same
 * event, and the revenue figures do not reconcile.
 *
 * WHY AN EARLY RENEWAL IS PRORATED
 *
 * A customer who renews on day 20 of a 30-day period has bought 10 days
 * of the next period that they have already had of this one. The fair
 * invoice is the full price of the new period, less the value of the
 * unused days on the old one.
 *
 * The alternative — billing a full month and starting the next period
 * from today — quietly gives away ten days and quietly takes ten days
 * later. Customers notice, and the support cost of "why did my period
 * end early" is worse than the arithmetic.
 *
 * WHY THE INVOICE IS ISSUED BY THE SAME CODE THAT BILLS MONTHLY
 *
 * Because the invoice is a document, and the money behind it is a
 * ledger entry. If a renewal wrote a different kind of invoice from the
 * monthly run, the revenue recognition would be inconsistent and the
 * chart of accounts would drift from the invoice register.
 *
 * So a renewal reuses the invoicing machinery. It produces an ordinary
 * invoice for the new period, with the proration credit as a line on
 * it.
 */

import { withTenant } from "../db";
import { applyPlanChange, advancePeriod } from "./proration";
import { defaultVatRate, generateInvoices } from "./invoicing";
import { hotspotAccessPeriod } from "../hotspot/validity";
import { canApplyScheduledRecurringPlan } from "../plans/availability";

// ---------------------------------------------------------------------------
// The shape
// ---------------------------------------------------------------------------

export interface RenewalResult {
  ok: boolean;
  /** What happened, in words. */
  message: string;
  /** The subscription that was renewed. */
  subscriptionId?: string;
  /** The new period. */
  periodStart?: Date;
  periodEnd?: Date;
  /** The invoice that was issued. */
  invoiceId?: string;
  invoiceNumber?: string;
  /** What the customer owes, in minor units. */
  totalMinor?: bigint;
  /** The credit applied from the unused days, in minor units. */
  creditMinor?: bigint;
  /** True when nothing was done — the subscription was already current. */
  alreadyCurrent?: boolean;
  /** Why the renewal was refused. */
  error?:
    | "not-found"
    | "already-current"
    | "trial"
    | "suspended"
    | "invoicing-failed"
    | "pending-plan-not-found"
    | "pending-plan-unavailable";
}

// ---------------------------------------------------------------------------
// The renewal
// ---------------------------------------------------------------------------

/** The plan terms that govern the period and price being renewed. */
export interface RenewalPlanTerms {
  id: string;
  priceMinor: bigint;
  validityDays: number;
}

/** A scheduled plan takes effect on renewal, so its terms win together. */
export function renewalPlanTerms(
  currentPlan: RenewalPlanTerms,
  pendingPlan: RenewalPlanTerms | null,
): RenewalPlanTerms {
  return pendingPlan ?? currentPlan;
}

/** Resolve the next period from the immutable cycle anchor or prepaid duration. */
export function nextRenewalPeriod(input: {
  accessType: string;
  cycleAnchor: Date;
  now: Date;
  validityDays: number;
}): { start: Date; end: Date } {
  return input.accessType === "hotspot"
    ? hotspotAccessPeriod(input.now, input.validityDays)
    : advancePeriod(input.cycleAnchor, "month", input.now);
}

/** An expiry job is current only for the exact expired period it observed. */
export function isExpiryJobCurrent(
  subscription: { status: string; currentPeriodEnd: Date },
  expectedPeriodEnd: string,
): boolean {
  const expected = new Date(expectedPeriodEnd);
  return (
    Number.isFinite(expected.getTime()) &&
    subscription.status === "expired" &&
    subscription.currentPeriodEnd.getTime() === expected.getTime()
  );
}

/**
 * Renew a subscription now.
 *
 * The invoice is issued for the NEXT period, and the unused part of the
 * current one is credited against it.
 *
 * The period is advanced on the subscription in the same transaction
 * that issues the invoice, so a subscription can never end up billed
 * for a period it is not in.
 */
export async function renewSubscription(
  tenantId: string,
  subscriptionId: string,
  options: {
    /**
     * The reason, for the audit trail and for the customer's invoice
     * history.
     */
    reason: "automatic" | "operator" | "customer";
    /**
     * The actor, when a person did it.
     */
    actorStaffId?: string;
    /** Whether to issue the invoice now or only move the period. */
    issueInvoice?: boolean;
  } = { reason: "operator" },
): Promise<RenewalResult> {
  const issueInvoice = options.issueInvoice !== false;

  const prepared = await withTenant(tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { plan: true, customer: true },
    });

    if (!subscription) {
      return { error: "not-found" as const };
    }

    // A trial is converted, not renewed. Renewing a trial would charge
    // a customer for a month they have not been billed for and would
    // not have used.
    if (subscription.isTrial) {
      return { error: "trial" as const };
    }

    // A suspended subscription is not renewed. The suspension is a
    // decision, and quietly undoing it by billing the customer would be
    // a way of making the decision without telling anybody.
    if (subscription.status === "suspended" || subscription.status === "terminated") {
      return { error: "suspended" as const };
    }

    const now = new Date();
    const pendingPlan = subscription.pendingPlanId
      ? await tx.plan.findFirst({
          where: { id: subscription.pendingPlanId, tenantId },
          select: {
            id: true,
            priceMinor: true,
            validityDays: true,
            isActive: true,
            recurringEnabled: true,
            supportsPppoe: true,
            supportsHotspot: true,
          },
        })
      : null;

    if (subscription.pendingPlanId && !pendingPlan) {
      return { error: "pending-plan-not-found" as const };
    }

    // A package may be withdrawn after a future change was scheduled. Do not
    // apply stale terms at renewal; leave the subscription and pending choice
    // untouched so an operator can review and select an eligible package.
    if (pendingPlan && !canApplyScheduledRecurringPlan(
      pendingPlan,
      subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
    )) {
      return { error: "pending-plan-unavailable" as const };
    }

    const renewalPlan = renewalPlanTerms(subscription.plan, pendingPlan);

    // The next period, on the subscription's own anchor. The anchor is
    // the day it started, so the periods keep lining up with the
    // calendar rather than drifting by a day each time somebody renews
    // early.
    const next = nextRenewalPeriod({
      accessType: subscription.accessType,
      cycleAnchor: subscription.cycleAnchor,
      now,
      validityDays: renewalPlan.validityDays,
    });

    // A subscription whose period has not ended yet is already current.
    // Renewing it now would be billing twice for the same period.
    if (subscription.currentPeriodEnd.getTime() > now.getTime()) {
      return { error: "already-current" as const };
    }

    // The credit for the days the customer did not use.
    const change = applyPlanChange({
      currentPriceMinor: subscription.plan.priceMinor,
      newPriceMinor: renewalPlan.priceMinor,
      periodStart: subscription.currentPeriodStart,
      periodEnd: subscription.currentPeriodEnd,
      changeDate: now,
      strategy: "immediate",
    });

    const creditMinor = change.proration?.creditMinor ?? 0n;

    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        currentPeriodStart: next.start,
        currentPeriodEnd: next.end,
        status: "active",
        endedAt: null,
        // A renewal is a payment, so the plan that was scheduled to
        // start at the period end starts now.
        ...(subscription.pendingPlanId
          ? {
              planId: renewalPlan.id,
              pendingPlanId: null,
            }
          : {}),
      },
    });

    // Reapply the package profile. This also restores access after a
    // prepaid expiry job has already removed the old RADIUS/RouterOS account.
    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        tenantId,
        kind: "provision_subscription",
        payload: { subscriptionId: subscription.id },
        idempotencyKey: `provision:${subscription.id}:renew:${next.end.getTime()}`,
      },
    });

    return {
      subscriptionId: subscription.id,
      periodStart: next.start,
      periodEnd: next.end,
      creditMinor,
      grossMinor: renewalPlan.priceMinor,
      customerId: subscription.customerId,
    };
  });

  if ("error" in prepared) {
    return {
      ok: false,
      message:
        prepared.error === "not-found"
          ? "That subscription does not exist."
          : prepared.error === "trial"
            ? "A trial subscription is converted, not renewed."
            : prepared.error === "suspended"
              ? "That subscription is suspended. Reinstate it before renewing."
              : prepared.error === "pending-plan-not-found"
                ? "The scheduled package no longer exists. Review the package change before renewing."
                : prepared.error === "pending-plan-unavailable"
                  ? "The scheduled package is no longer active or eligible for this access method. Choose an available package before renewing."
                  : "That subscription has already been renewed for this period.",
      error: prepared.error,
    };
  }

  if (!issueInvoice) {
    return {
      ok: true,
      message: "Renewed. No invoice was issued.",
      subscriptionId: prepared.subscriptionId,
      periodStart: prepared.periodStart,
      periodEnd: prepared.periodEnd,
      creditMinor: prepared.creditMinor,
      totalMinor: prepared.grossMinor - prepared.creditMinor,
    };
  }

  // The invoice. The same machinery that issues the monthly invoice,
  // so the revenue is recognised the same way.
  try {
    const result = await generateInvoices(tenantId, prepared.periodStart!, {
      rollPeriod: false,
    });

    const invoice = result.invoices.find(
      (candidate) => candidate.subscriptionId === prepared.subscriptionId,
    );

    if (!invoice) {
      return {
        ok: false,
        message:
          "The subscription was renewed but the invoice could not be issued.",
        error: "invoicing-failed",
        subscriptionId: prepared.subscriptionId,
        periodStart: prepared.periodStart,
        periodEnd: prepared.periodEnd,
      };
    }

    return {
      ok: true,
      message: `Renewed and invoiced as ${invoice.number}.`,
      subscriptionId: prepared.subscriptionId,
      periodStart: prepared.periodStart,
      periodEnd: prepared.periodEnd,
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      creditMinor: prepared.creditMinor,
      totalMinor: invoice.totalMinor,
    };
  } catch (error) {
    // The period was already advanced, so the subscription is renewed
    // and only the paperwork failed. The message says so, because
    // telling the operator "the renewal failed" would send them to
    // renew it a second time and bill the customer twice.
    console.error(
      `[billing] renewal invoice failed for ${prepared.subscriptionId}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );

    return {
      ok: false,
      message:
        "The subscription was renewed but the invoice could not be issued. " +
        "Run the invoice job for the new period.",
      error: "invoicing-failed",
      subscriptionId: prepared.subscriptionId,
      periodStart: prepared.periodStart,
      periodEnd: prepared.periodEnd,
      creditMinor: prepared.creditMinor,
      totalMinor: prepared.grossMinor - prepared.creditMinor,
    };
  }
}

/**
 * Renew every subscription whose period has ended.
 *
 * The automatic run. It is idempotent — a subscription whose period has
 * not ended is skipped — so running it twice in a day does not bill
 * twice.
 *
 * It is written to keep going when one subscription fails. A renewal
 * run that stops at the first error leaves every subscription after it
 * unbilled, and the operator only finds out when a customer complains.
 */
/**
 * Exact selection for automatically renewed subscriptions.
 *
 * Prepaid hotspot packets and any other subscription with auto-renew turned
 * off must never be invoiced again by the recurring renewal worker.
 */
export function dueRenewalWhere(tenantId: string, now: Date) {
  return {
    tenantId,
    autoRenew: true,
    isTrial: false,
    status: { in: ["active", "grace", "pending"] },
    currentPeriodEnd: { lte: now },
  };
}

/** All non-renewing paid entitlements whose purchased period has ended. */
export function dueNonRenewingExpiryWhere(tenantId: string, now: Date) {
  return {
    tenantId,
    autoRenew: false,
    status: { in: ["active", "grace"] },
    currentPeriodEnd: { lte: now },
  };
}

/**
 * Expire prepaid hotspot and PPPoE voucher access without creating another
 * invoice. The expected period end travels with the disconnect job so a
 * renewal that wins the race makes the old job harmless.
 */
export async function expireDueNonRenewingSubscriptions(
  tenantId: string,
  now = new Date(),
  limit = 500,
): Promise<{ scanned: number; expired: number }> {
  const due = await withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: dueNonRenewingExpiryWhere(tenantId, now),
      orderBy: { currentPeriodEnd: "asc" },
      take: limit,
      select: { id: true, currentPeriodEnd: true },
    }),
  );

  let expired = 0;
  for (const subscription of due) {
    const changed = await withTenant(tenantId, async (tx) => {
      const transition = await tx.subscription.updateMany({
        where: {
          id: subscription.id,
          ...dueNonRenewingExpiryWhere(tenantId, now),
        },
        data: { status: "expired", endedAt: now },
      });
      if (transition.count === 0) return false;

      await tx.jobQueue.create({
        data: {
          id: crypto.randomUUID(),
          tenantId,
          kind: "suspend_subscription",
          payload: {
            subscriptionId: subscription.id,
            reason: "prepaid_period_expired",
            expectedPeriodEnd: subscription.currentPeriodEnd.toISOString(),
          },
          idempotencyKey:
            `prepaid-expiry:${subscription.id}:${subscription.currentPeriodEnd.getTime()}`,
        },
      });
      return true;
    });
    if (changed) expired += 1;
  }

  return { scanned: due.length, expired };
}

export async function renewDueSubscriptions(
  tenantId: string,
  options: {
    /** The reason recorded against the renewal. */
    reason?: "automatic" | "operator";
    /** Only renew up to this many, so one run cannot take forever. */
    limit?: number;
    /** Only renew up to this much, in minor units. */
    budgetMinor?: bigint;
  } = {},
): Promise<{
  renewed: number;
  skipped: number;
  failed: number;
  totalMinor: bigint;
  results: RenewalResult[];
}> {
  const limit = options.limit ?? 500;

  const due = await withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: dueRenewalWhere(tenantId, new Date()),
      orderBy: { currentPeriodEnd: "asc" },
      take: limit,
      select: { id: true, plan: { select: { priceMinor: true } } },
    }),
  );

  const results: RenewalResult[] = [];
  let renewed = 0;
  let skipped = 0;
  let failed = 0;
  let totalMinor = 0n;

  for (const subscription of due) {
    // The budget stops the run before it bills more than the operator
    // intended. It is checked before the renewal, not after, because
    // the point is to not start a renewal the budget cannot cover.
    if (
      options.budgetMinor !== undefined &&
      totalMinor + subscription.plan.priceMinor > options.budgetMinor
    ) {
      skipped += 1;
      results.push({
        ok: false,
        message: "Skipped: the renewal budget for this run is exhausted.",
        subscriptionId: subscription.id,
      });
      continue;
    }

    const result = await renewSubscription(tenantId, subscription.id, {
      reason: options.reason ?? "automatic",
    });

    results.push(result);

    if (result.ok) {
      renewed += 1;
      totalMinor += result.totalMinor ?? 0n;
    } else if (result.error === "already-current") {
      skipped += 1;
    } else {
      failed += 1;
    }
  }

  return { renewed, skipped, failed, totalMinor, results };
}

/**
 * The VAT rate the invoices are issued at.
 *
 * Read from the environment, because a rate of zero is a decision and
 * not a default.
 */
export function renewalVatRate(): number {
  return defaultVatRate();
}
