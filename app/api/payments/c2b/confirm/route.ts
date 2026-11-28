import { NextResponse } from "next/server";
import { withTenant } from "@/lib/db";
import { readShortCode, resolveC2bCustomer, parseAmountMinor } from "@/lib/payments/c2b";
import { primarySubscription } from "@/lib/billing/amount-due";
import { paymentClearsSuspension } from "@/lib/subscriptions/lifecycle";

export const dynamic = "force-dynamic";

/**
 * C2B confirmation callback.
 *
 * The customer paid against the short code, so this is the notification
 * that the money arrived. It is the same money the customer may also have
 * paid through STK, so the confirmation is recorded as an event keyed on the
 * provider's transaction id — a repeated confirmation is ignored.
 *
 * The customer is resolved by account reference, phone and paybill — see
 * src/lib/payments/c2b.ts for why a bare account reference is not enough.
 * The account number is unique per tenant, not globally, so a lookup that
 * ignored the tenant could credit one operator's customer with another
 * operator's money.
 *
 * The ledger posting is queued rather than done inline: the callback is on
 * Daraja's critical path and a slow response makes Safaricom retry it.
 */
export async function POST(req: Request) {
  let body: {
    TransID?: string;
    TransTime?: string;
    TransAmount?: string | number;
    MSISDN?: string;
    BillRefNumber?: string;
    OrgName?: string;
    BusinessShortCode?: string;
    OrgAccountCode?: string;
  };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "malformed body" }, { status: 400 });
  }

  const transId = body.TransID?.trim();
  const reference = body.BillRefNumber?.trim();

  if (!transId || !reference) {
    return NextResponse.json({ error: "malformed confirmation" }, { status: 400 });
  }

  try {
    const customer = await resolveC2bCustomer({
      reference,
      msisdn: body.MSISDN ?? null,
      shortCode: readShortCode(body),
    });

    if (!customer) {
      // Unknown reference, or an ambiguous one. The customer paid against a
      // bill that cannot be resolved to exactly one account, which is a
      // reconciliation item rather than a service change.
      return NextResponse.json({
        ResultCode: 1,
        ResultDesc: "Unknown account",
      });
    }

    // Unique on (provider, external_id): a repeated confirmation is a
    // no-op, so a retry cannot credit the customer twice.
    const existing = await withTenant(customer.tenantId, (tx) =>
      tx.paymentEvent.findFirst({
        where: { provider: "mpesa", externalId: `c2b:${transId}` },
      }),
    );

    if (!existing) {
      // The amount arrives in whole shillings as a string. It is converted
      // through the minor-unit integer, never a float.
      const amountMinor = parseAmountMinor(body.TransAmount);

      await withTenant(customer.tenantId, async (tx) => {
        /*
         * Which service this payment is for.
         *
         * The customer paid a bill by typing their account number, so the
         * platform has to work out whose service this was. The live
         * PPPoE subscription is the answer — and finding it here is what
         * makes the paybill equivalent to paying from the portal.
         */
        const subscription = await primarySubscription(
          tx,
          customer.tenantId,
          customer.customerId,
        );

        const created = await tx.paymentIntent.create({
          data: {
            tenantId: customer.tenantId,
            customerId: customer.customerId,
            subscriptionId: subscription?.id ?? null,
            amountMinor,
            currency: "KES",
            phone: body.MSISDN ?? null,
            status: "success",
            mpesaReceiptNumber: transId,
            settledAt: new Date(),
            metadata: {
              source: "c2b",
              accountNumber: customer.accountNumber,
              ...(subscription ? { subscriptionId: subscription.id } : {}),
            },
          },
        });

        await tx.paymentEvent.create({
          data: {
            tenantId: customer.tenantId,
            paymentIntentId: created.id,
            provider: "mpesa",
            eventType: "c2b_confirmation",
            externalId: `c2b:${transId}`,
            payload: body as never,
          },
        });

        // The money into the books.
        await tx.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            tenantId: customer.tenantId,
            kind: "post_ledger_entry",
            payload: {
              intentId: created.id,
              amountMinor: amountMinor.toString(),
              customerId: customer.customerId,
            },
            idempotencyKey: `ledger:${created.id}`,
          },
        });

        /*
         * The money onto the account.
         *
         * Without this job the paybill records that the money arrived and
         * nothing else: the bills stay open, the arrears page goes on
         * chasing a customer who has paid, and an overpayment has nowhere
         * to sit. This is the step that splits the payment across the
         * bills it settles and holds the remainder as credit.
         */
        await tx.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            tenantId: customer.tenantId,
            kind: "apply_payment",
            payload: { intentId: created.id },
            idempotencyKey: `apply:${created.id}`,
          },
        });

        /*
         * The account back in service.
         *
         * This is the moment the customer has been waiting for: they typed
         * their account number into the paybill, they paid, and now they
         * can log in. The STK path has always done this; the paybill path
         * did not, so a customer who paid by paybill stayed suspended.
         *
         * A subscription the OPERATOR paused is left paused. Money does not
         * undo a decision the operator made by hand — see
         * lib/subscriptions/lifecycle.ts.
         */
        if (
          subscription &&
          subscription.status !== "active" &&
          paymentClearsSuspension(subscription.suspendReason)
        ) {
          await tx.jobQueue.create({
            data: {
              id: crypto.randomUUID(),
              tenantId: customer.tenantId,
              kind: "release_service",
              payload: { intentId: created.id },
              idempotencyKey: `release:${created.id}`,
            },
          });
        }

        return created;
      });
    }

    return NextResponse.json({ ResultCode: 0, ResultDesc: "Accepted" });
  } catch (err) {
    console.error("[c2b] confirmation failed", err);
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
}
