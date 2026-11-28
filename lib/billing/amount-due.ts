/**
 * What an account owes, right now.
 *
 * WHY THIS EXISTS
 * ---------------
 * A paybill needs to tell the customer how much to pay. A customer standing
 * at a till with a handset needs to be told the same number the operator
 * sees on the account. And a support agent answering "how much do I owe?"
 * needs one answer, not two.
 *
 * So the amount is computed once, here, and every surface that needs it
 * asks this module.
 *
 * THE ORDER OF THE ANSWERS
 * -------------------------
 * 1. **What is owed on an invoice.** An open or overdue bill is the
 *    strongest statement of what the customer owes, and if there is one,
 *    that is the number. The sum of what is LEFT on each bill, because a
 *    bill that has been part-paid is not owed in full.
 *
 * 2. **The package price.** When nothing is billed yet, the customer still
 *    owes the month they are buying. The plan price on their live
 *    subscription is that number.
 *
 * 3. **Nothing.** When neither is known — no subscription, no plan, no
 *    bill — there is no amount to quote, and the caller is told so rather
 *    than being handed a zero that would look like "free".
 *
 * STAFF
 * -----
 * A staff account is not billed, so there is no amount due for it. The
 * function says so explicitly rather than returning zero, because "you owe
 * nothing" and "we do not know what you owe" are different answers and the
 * caller has to be able to tell them apart.
 */

import type { TenantClient } from "@/lib/db";

export type AmountDueReason =
  | "invoice"
  | "package"
  | "staff"
  | "nothing";

export interface AmountDue {
  /** The amount owed, in minor units. Zero when the reason is "staff". */
  amountMinor: bigint;
  reason: AmountDueReason;
  /** The invoices the amount came from, for a receipt or a message. */
  invoiceIds: string[];
}

/**
 * The customer's live subscription.
 *
 * "Live" means the one that carries the service: not cancelled, and either
 * active or suspended. A suspended subscriber is still a subscriber — they
 * still owe for the month they bought, and they still need to be activated
 * when they pay.
 *
 * If a customer somehow has more than one, the most recently created wins.
 * That is a data problem rather than a business rule, and picking one
 * deterministically is better than refusing to answer.
 */
export async function primarySubscription(
  tx: TenantClient,
  tenantId: string,
  customerId: string,
) {
  const subs = await tx.subscription.findMany({
    where: {
      tenantId,
      customerId,
      status: { notIn: ["cancelled"] },
      accessType: "pppoe",
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      planId: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      isTrial: true,
      radiusUsername: true,
      // Why it is not in service, so the caller can tell an operator's
      // pause from a suspension for non-payment. A payment clears the
      // second and must not clear the first.
      suspendReason: true,
    },
  });
  return subs[0] ?? null;
}

/**
 * What the account owes.
 */
export async function amountDue(
  tx: TenantClient,
  tenantId: string,
  customerId: string,
): Promise<AmountDue> {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { isStaff: true },
  });

  if (!customer) {
    return { amountMinor: 0n, reason: "nothing", invoiceIds: [] };
  }

  // Staff are not billed. There is no amount to quote.
  if (customer.isStaff) {
    return { amountMinor: 0n, reason: "staff", invoiceIds: [] };
  }

  // What is left on the bills that are still open.
  const open = await tx.invoice.findMany({
    where: {
      tenantId,
      customerId,
      status: { in: ["open", "overdue"] },
    },
    orderBy: [{ dueAt: "asc" }, { issuedAt: "asc" }],
    select: {
      id: true,
      totalMinor: true,
      amountPaidMinor: true,
    },
  });

  const outstanding = open.reduce(
    (sum, invoice) => sum + (invoice.totalMinor - invoice.amountPaidMinor),
    0n,
  );

  if (outstanding > 0n) {
    return {
      amountMinor: outstanding,
      reason: "invoice",
      invoiceIds: open.map((i) => i.id),
    };
  }

  // Nothing billed yet — so the month they are buying is what is due.
  const subscription = await primarySubscription(tx, tenantId, customerId);
  if (subscription) {
    const plan = await tx.plan.findFirst({
      where: { id: subscription.planId, tenantId },
      select: { priceMinor: true },
    });
    if (plan && plan.priceMinor > 0n) {
      return {
        amountMinor: plan.priceMinor,
        reason: "package",
        invoiceIds: [],
      };
    }
  }

  return { amountMinor: 0n, reason: "nothing", invoiceIds: [] };
}
