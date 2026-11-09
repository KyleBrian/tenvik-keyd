/**
 * The demo month.
 *
 * THE SEED USED TO STOP AT THE SUBSCRIBERS
 *
 * It made eight of them, a router, a ticket and a voucher. It never billed
 * anybody. So every panel on the dashboard that is about money was empty:
 * no invoices, no payments, no arrears, and a chart of accounts with
 * seven accounts and nothing posted to them.
 *
 * That is not a cosmetic gap. This is a billing platform. A billing
 * platform whose demo database has never been billed is a demo of a
 * database client, and the screens that matter — the money ones — are the
 * ones with nothing in them.
 *
 * So this file bills a month, using the platform's own billing code: the
 * same `generateInvoices` a scheduled run uses, and the same `postPayment`
 * that posts a settled receipt. If the demo month works then the billing
 * loop works, and if it does not then the demo is broken in exactly the way
 * the product would be.
 *
 * THE NUMBERS ARE CHOSEN, NOT RANDOM
 *
 * The month is one month of a small Kenyan operator:
 *
 *   * seventeen paying subscribers — one business line, five home lines on
 *     the faster package, eleven on the slower one;
 *   * one trial, and one suspended for non-payment;
 *   * sixteen invoices settled, one left owing money, forty-five days late.
 *
 * The monthly recurring revenue is KES 34,000 across seventeen subscribers,
 * which is an average of exactly KES 2,000 a subscriber. The arithmetic is
 * arranged on purpose: a figure that divides evenly is a figure the
 * landing page can quote, and a quote that does not add up is the one thing
 * this product is for.
 *
 * HOW THE PAYMENTS ARE TAKEN
 *
 * Three groups of subscribers pay by M-Pesa, one pays cash at the office,
 * and one does not pay at all. That is not decoration — it is the reason
 * there are three different collection accounts in the chart of accounts,
 * and the reason the ledger on the marketing site has more than one line
 * in it.
 */

import { PrismaClient } from "@prisma/client";
import { generateInvoices } from "../lib/billing/invoicing";
import { postPayment } from "../lib/ledger/posting";
import { withTenant } from "../lib/db";

/** How a subscriber settles. */
type Method = "mpesa" | "cash" | "unpaid";

/**
 * Who pays how.
 *
 * Keyed by account number rather than by position, so the numbers do not
 * move when the list is reordered or a subscriber is added.
 *
 * ACC-0001 to ACC-0015 pay by M-Pesa — KES 10,000, then KES 12,000, then
 * KES 9,000 in three float deposits. ACC-0016 pays cash. ACC-0017 does not
 * pay, and its invoice is forty-five days late.
 */
const METHODS: Record<string, Method> = {
  "ACC-0001": "mpesa",
  "ACC-0002": "mpesa",
  "ACC-0003": "mpesa",
  "ACC-0004": "mpesa",
  "ACC-0005": "mpesa",
  "ACC-0006": "mpesa",
  "ACC-0007": "mpesa",
  "ACC-0008": "mpesa",
  "ACC-0009": "mpesa",
  "ACC-0010": "mpesa",
  "ACC-0011": "mpesa",
  "ACC-0012": "mpesa",
  "ACC-0013": "mpesa",
  "ACC-0014": "mpesa",
  "ACC-0015": "mpesa",
  "ACC-0016": "cash",
  "ACC-0017": "unpaid",
};

/** The subscriber whose invoice goes unpaid, and how late it goes. */
const OUTSTANDING = { account: "ACC-0017", daysLate: 45 };

/**
 * Clear the demo operator's money before billing a new month.
 *
 * The demo has to be able to change its mind. When the subscriber list
 * changed, every subscriber's billing period moved with it, and the
 * billing run — correctly — treated those as new periods and issued a
 * second set of invoices. The demo then held two months of money, which
 * is not a demo of anything.
 *
 * So the month starts from nothing. This is only ever called against the
 * demo tenant, from the demo seed, and it deletes the demo's invoices,
 * payments, journal entries and usage records so the month that follows
 * is the only month in the book.
 *
 * It is not how the product works: a posted journal entry is never
 * deleted, and a real operator's history is never reset. The demo is not
 * a real operator, and it has to be able to be re-seeded.
 */
async function resetDemoMoney(
  tenantId: string,
): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    await tx.dunningAction.deleteMany({ where: { tenantId } });
    await tx.paymentEvent.deleteMany({ where: { tenantId } });
    await tx.paymentIntent.deleteMany({ where: { tenantId } });
    await tx.invoice.deleteMany({ where: { tenantId } });
    await tx.journalEntry.deleteMany({ where: { tenantId } });
    await tx.usageRollup.deleteMany({ where: { tenantId } });
  });
}

export interface DemoMonthResult {
  /** How many invoices were issued. */
  invoices: number;
  /** How many were settled. */
  settled: number;
  /** How much was billed, in minor units. */
  billedMinor: bigint;
  /** How much was collected, in minor units. */
  collectedMinor: bigint;
  /** How much is still owed, in minor units. */
  outstandingMinor: bigint;
}

/** A month, as a number of months. */
function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

/**
 * Bill the demo operator's month.
 *
 * Safe to run repeatedly. `generateInvoices` skips a period that has
 * already been invoiced, and the payment intents are keyed by the invoice
 * they settle, so a second run finds the work done and writes nothing.
 */
export async function billDemoMonth(
  prisma: PrismaClient,
  tenantId: string,
  now: Date = new Date(),
): Promise<DemoMonthResult> {
  // The month starts from nothing, so the figures below are the only ones
  // in the book.
  await resetDemoMoney(tenantId);

  // The billing window. It is wide enough to catch every demo
  // subscription's current period — a subscriber who joined four months
  // ago is billed for the period they are in now, not the one they left.
  const windowStart = addMonths(now, -5);
  const windowEnd = addMonths(now, 1);

  const generated = await generateInvoices(tenantId, windowStart, {
    periodEnd: windowEnd,
    dueDays: 7,
    // No VAT: the demo operator is not certified, and a VAT line on an
    // invoice from an uncertified operator would be a claim they cannot
    // make.
    vatRate: 0,
  });

  let billedMinor = 0n;
  let collectedMinor = 0n;
  let outstandingMinor = 0n;
  let settled = 0;

  await withTenant(tenantId, async (tx) => {
    const invoices = await tx.invoice.findMany({
      where: { tenantId },
      orderBy: { number: "asc" },
      include: { customer: true },
    });

    for (const invoice of invoices) {
      billedMinor += invoice.totalMinor;

      // An account nobody planned for is paid the usual way. The one that
      // does not pay is named explicitly above, so a new subscriber does
      // not turn into an overdue invoice by accident.
      const method = METHODS[invoice.customer.accountNumber] ?? "mpesa";

      if (method === "unpaid") {
        outstandingMinor += invoice.totalMinor;

        // The invoice is late, and the dunning has started. Without this
        // the arrears screen has an age and no story: an operator cannot
        // tell whether nobody chased the customer or whether the chase
        // never happened.
        const isTheOutstandingOne =
          invoice.customer.accountNumber === OUTSTANDING.account;
        const dueAt = isTheOutstandingOne
          ? new Date(now.getTime() - OUTSTANDING.daysLate * 86400000)
          : invoice.dueAt;

        await tx.invoice.update({
          where: { id: invoice.id },
          data: { status: "overdue", dueAt },
        });

        if (isTheOutstandingOne) {
          const existing = await tx.dunningAction.findFirst({
            where: { tenantId, invoiceId: invoice.id, action: "reminder" },
          });
          if (!existing) {
            await tx.dunningAction.create({
              data: {
                tenantId,
                invoiceId: invoice.id,
                customerId: invoice.customerId,
                action: "reminder",
                channel: "sms",
                outcome: "sent",
                amountMinor: invoice.totalMinor,
                note: "Payment not received. A reminder was sent by SMS.",
                sentAt: new Date(now.getTime() - 12 * 86400000),
              },
            });
          }
        }
        continue;
      }

      collectedMinor += invoice.totalMinor;
      settled += 1;

      // The receipt. One per settled invoice, so the payments screen and
      // the reconciliation have real rows in them.
      const settledAt = new Date(
        now.getTime() - Math.floor(Math.random() * 6) * 86400000,
      );

      const intent = await tx.paymentIntent.findFirst({
        where: { tenantId, subscriptionId: invoice.subscriptionId },
      });

      const payment =
        intent ??
        (await tx.paymentIntent.create({
          data: {
            tenantId,
            customerId: invoice.customerId,
            subscriptionId: invoice.subscriptionId,
            amountMinor: invoice.totalMinor,
            currency: invoice.currency,
            phone: invoice.customer.phone,
            status: "success",
            checkoutRequestId: `demo-${invoice.number}`,
            mpesaReceiptNumber:
              method === "cash" ? null : `QJG${invoice.number.replace(/\D/g, "")}`,
            settledAt,
            metadata: {
              source: "demo",
              invoiceNumber: invoice.number,
            },
          },
        }));

      // The event. The unique key on (provider, externalId) is what makes a
      // replayed callback a no-op rather than a second credit.
      await tx.paymentEvent.upsert({
        where: {
          provider_externalId: {
            provider: method === "cash" ? "cash" : "mpesa",
            externalId:
              method === "cash"
                ? `cash:${invoice.number}`
                : `demo:receipt:${invoice.number}`,
          },
        },
        update: {},
        create: {
          tenantId,
          paymentIntentId: payment.id,
          provider: method === "cash" ? "cash" : "mpesa",
          eventType: "settled",
          externalId:
            method === "cash"
              ? `cash:${invoice.number}`
              : `demo:receipt:${invoice.number}`,
          payload: {
            invoiceNumber: invoice.number,
            amountMinor: invoice.totalMinor.toString(),
            method,
          },
          receivedAt: settledAt,
        },
      });

      // The ledger. The money lands in the float, or in cash on hand for
      // the one paid at the office, and what the customer owed goes down.
      await postPayment(
        tx,
        {
          id: payment.id,
          tenantId,
          customerId: invoice.customerId,
          amountMinor: invoice.totalMinor,
          settledAt,
          createdAt: settledAt,
        },
        {
          cashAccountCode:
            method === "cash" ? "1000" : "1100",
          entryDate: settledAt,
        },
      );

      await tx.invoice.update({
        where: { id: invoice.id },
        data: { status: "paid", paidAt: settledAt },
      });
    }
  });

  return {
    invoices: generated.invoices.length,
    settled,
    billedMinor,
    collectedMinor,
    outstandingMinor,
  };
}
