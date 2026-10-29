import { NextResponse } from "next/server";
import { withTenant } from "@/lib/db";
import { readShortCode, resolveC2bCustomer, parseAmountMinor } from "@/lib/payments/c2b";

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

      const intent = await withTenant(customer.tenantId, async (tx) => {
        const created = await tx.paymentIntent.create({
          data: {
            tenantId: customer.tenantId,
            customerId: customer.customerId,
            amountMinor,
            currency: "KES",
            phone: body.MSISDN ?? null,
            status: "success",
            mpesaReceiptNumber: transId,
            settledAt: new Date(),
            metadata: {
              source: "c2b",
              accountNumber: customer.accountNumber,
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

        return created;
      });

      void intent;
    }

    return NextResponse.json({ ResultCode: 0, ResultDesc: "Accepted" });
  } catch (err) {
    console.error("[c2b] confirmation failed", err);
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
}
