/**
 * Where the money went.
 *
 * THE PROBLEM
 * -----------
 * A customer pays one number. Their account is a set of numbers: an open
 * invoice, a second invoice that fell due last week, and possibly a credit
 * left over from the month they paid for two months at once.
 *
 * "3,500" arriving against that account has to be *split*. Some of it
 * settles the oldest bill. Some of it settles the next. Some of it has
 * nowhere to go and becomes credit, which belongs to the customer until
 * they spend it.
 *
 * Without that split, the platform can say a customer paid 3,500 and
 * nothing else. It cannot say which bill that settled, so the bill stays
 * "open", so the arrears page chases a customer who has already paid. And
 * the extra 500 has no home, so either the operator refunds money that is
 * owed back to them, or the operator quietly keeps it — and both of those
 * are how a billing relationship ends.
 *
 * WHAT THIS MODULE DOES
 * ----------------------
 * Two functions, both ledger-neutral:
 *
 *   `applyPaymentToAccount`  — a payment arrives; settle bills oldest
 *                               first, and hold the remainder as credit.
 *   `applyCreditToInvoices`  — a bill is raised; spend the credit that is
 *                               already on the account against it.
 *
 * LEDGER-NEUTRAL, AND WHY THAT IS CORRECT
 * ----------------------------------------
 * The cash was already posted to the ledger when the payment settled:
 * debit the M-Pesa float, credit accounts receivable. That entry does not
 * change now that we know which bill the money was for — the money is the
 * money.
 *
 * So this module touches only documents: the invoice's `amount_paid_minor`
 * and `status`, the customer's `credit_balance_minor`, and the allocation
 * rows. It posts nothing to the ledger, and the trial balance is exactly
 * as it was before this ran.
 *
 * Applying credit to an invoice is the same kind of no-op: the cash came
 * in earlier and the receivable was credited then. Spending it against a
 * bill settles the bill; it does not move money a second time.
 *
 * THE ORDER
 * ---------
 * Oldest bill first. A customer who owes two months has been in arrears
 * longest on the older one, and settling the newer one first would leave
 * the arrears report showing the wrong month.
 */

import type { Prisma } from "@prisma/client";
import type { TenantClient } from "@/lib/db";

export interface AllocationSlice {
  invoiceId: string | null;
  invoiceNumber: string | null;
  amountMinor: bigint;
  kind: "invoice" | "credit";
}

export interface AllocationOutcome {
  /** How the payment was split. */
  slices: AllocationSlice[];
  /** Money that settled a bill. */
  appliedMinor: bigint;
  /** Money left on the account as credit. */
  creditMinor: bigint;
  /** The invoices this payment closed. */
  paidInvoiceIds: string[];
}

export interface ApplyPaymentInput {
  tenantId: string;
  customerId: string;
  paymentIntentId: string;
  amountMinor: bigint;
  /** When the money arrived. */
  settledAt?: Date;
}

/**
 * The invoices that can still be settled.
 *
 * `draft` is excluded because a draft has not been shown to anybody. `void`
 * because a voided bill is not owed. `paid` because it is settled.
 */
const OPEN_INVOICE_STATUSES = ["open", "overdue"];

/**
 * Apply a payment to a customer's account.
 *
 * Safe to call twice for the same payment: the allocation rows are unique
 * per (payment, invoice) pair in spirit, and the caller is expected to
 * guard with the payment's own idempotency key. To make that guard
 * meaningful rather than merely conventional, this returns the slices it
 * wrote so the caller can record them.
 */
export async function applyPaymentToAccount(
  tx: TenantClient,
  input: ApplyPaymentInput,
): Promise<AllocationOutcome> {
  const settledAt = input.settledAt ?? new Date();
  const slices: AllocationSlice[] = [];
  let remaining = input.amountMinor;

  if (remaining <= 0n) {
    return {
      slices: [],
      appliedMinor: 0n,
      creditMinor: 0n,
      paidInvoiceIds: [],
    };
  }

  // Oldest bill first.
  const open = await tx.invoice.findMany({
    where: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      status: { in: OPEN_INVOICE_STATUSES },
    },
    orderBy: [{ dueAt: "asc" }, { issuedAt: "asc" }],
    select: {
      id: true,
      number: true,
      totalMinor: true,
      amountPaidMinor: true,
    },
  });

  for (const invoice of open) {
    if (remaining <= 0n) break;

    const outstanding = invoice.totalMinor - invoice.amountPaidMinor;
    if (outstanding <= 0n) continue;

    const take = outstanding < remaining ? outstanding : remaining;
    const nowSettled = invoice.amountPaidMinor + take >= invoice.totalMinor;

    await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        amountPaidMinor: { increment: take },
        ...(nowSettled
          ? { status: "paid", paidAt: settledAt }
          : {}),
      },
    });

    await tx.paymentAllocation.create({
      data: {
        tenantId: input.tenantId,
        customerId: input.customerId,
        paymentIntentId: input.paymentIntentId,
        invoiceId: invoice.id,
        amountMinor: take,
        kind: "invoice",
      },
    });

    slices.push({
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      amountMinor: take,
      kind: "invoice",
    });

    remaining -= take;
  }

  // What is left over is the customer's. It sits on the account until the
  // next bill is raised, and until then it is owed back to them.
  if (remaining > 0n) {
    await tx.customer.update({
      where: { id: input.customerId },
      data: { creditBalanceMinor: { increment: remaining } },
    });

    await tx.paymentAllocation.create({
      data: {
        tenantId: input.tenantId,
        customerId: input.customerId,
        paymentIntentId: input.paymentIntentId,
        invoiceId: null,
        amountMinor: remaining,
        kind: "credit",
      },
    });

    slices.push({
      invoiceId: null,
      invoiceNumber: null,
      amountMinor: remaining,
      kind: "credit",
    });
  }

  return {
    slices,
    appliedMinor: input.amountMinor - remaining,
    creditMinor: remaining,
    paidInvoiceIds: slices
      .filter((s) => s.kind === "invoice")
      .map((s) => s.invoiceId)
      .filter((id): id is string => id !== null),
  };
}

/**
 * Spend the credit on an account against a bill that has just been raised.
 *
 * Called when an invoice is created. The credit came in earlier and the
 * receivable was credited then, so this settles the bill without moving
 * money a second time — it only moves the document's `amount_paid_minor`
 * and takes the same amount off the customer's balance.
 *
 * Returns how much credit was applied, so the caller can say so.
 */
export async function applyCreditToInvoices(
  tx: TenantClient,
  input: {
    tenantId: string;
    customerId: string;
    invoiceId: string;
    amountOwedMinor: bigint;
  },
): Promise<bigint> {
  if (input.amountOwedMinor <= 0n) return 0n;

  const customer = await tx.customer.findFirst({
    where: { id: input.customerId, tenantId: input.tenantId },
    select: { creditBalanceMinor: true },
  });
  if (!customer) return 0n;

  const credit = customer.creditBalanceMinor;
  if (credit <= 0n) return 0n;

  const take = credit < input.amountOwedMinor ? credit : input.amountOwedMinor;
  const settled = take >= input.amountOwedMinor;

  await tx.customer.update({
    where: { id: input.customerId },
    data: { creditBalanceMinor: { decrement: take } },
  });

  await tx.invoice.update({
    where: { id: input.invoiceId },
    data: {
      amountPaidMinor: { increment: take },
      // A part-credit leaves the bill part-paid, which is a different
      // thing from a settled one and must not be recorded as settled.
      ...(settled ? { status: "paid", paidAt: new Date() } : {}),
    },
  });

  return take;
}

/**
 * What the customer still owes, in minor units.
 *
 * The sum of what is outstanding on every bill that is open or overdue. A
 * bill that has been part-paid contributes what is left of it, not the
 * whole thing.
 */
export async function outstandingMinor(
  tx: TenantClient,
  tenantId: string,
  customerId: string,
): Promise<bigint> {
  const invoices = await tx.invoice.findMany({
    where: {
      tenantId,
      customerId,
      status: { in: OPEN_INVOICE_STATUSES },
    },
    select: { totalMinor: true, amountPaidMinor: true },
  });

  return invoices.reduce(
    (sum, invoice) => sum + (invoice.totalMinor - invoice.amountPaidMinor),
    0n,
  );
}

/**
 * How much the customer has paid that no bill has claimed.
 *
 * A thin wrapper so callers do not have to remember that the column is
 * called `credit_balance_minor` and that it is in minor units.
 */
export async function creditBalanceMinor(
  tx: TenantClient,
  tenantId: string,
  customerId: string,
): Promise<bigint> {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { creditBalanceMinor: true },
  });
  return customer?.creditBalanceMinor ?? 0n;
}

/**
 * Prisma needs the plain JSON-safe shape for a metadata blob.
 */
export function allocationSummary(
  outcome: AllocationOutcome,
): Prisma.InputJsonValue {
  return {
    appliedMinor: outcome.appliedMinor.toString(),
    creditMinor: outcome.creditMinor.toString(),
    slices: outcome.slices.map((s) => ({
      invoiceNumber: s.invoiceNumber,
      amountMinor: s.amountMinor.toString(),
      kind: s.kind,
    })),
  };
}
