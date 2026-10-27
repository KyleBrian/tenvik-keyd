import { NextResponse } from "next/server";
import type { StkCallbackBody } from "@/lib/payments/daraja";
import { handleStkCallback } from "@/lib/payments/settle";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * STK push callback.
 *
 * Respond 200 immediately. Safaricom retries a slow callback, and every retry
 * is a chance to credit the customer twice.
 */
export async function POST(req: Request) {
  let body: StkCallbackBody;
  try {
    body = (await req.json()) as StkCallbackBody;
  } catch {
    return NextResponse.json({ error: "malformed body" }, { status: 400 });
  }

  if (!body?.stkCallback?.CheckoutRequestID) {
    return NextResponse.json({ error: "malformed callback" }, { status: 400 });
  }

  void processCallback(body).catch((err) => {
    console.error("[stk] callback processing failed", err);
  });

  return NextResponse.json({ ResultCode: 0, ResultDesc: "Accepted" });
}

async function processCallback(body: StkCallbackBody) {
  const prisma = getPrisma();
  const checkoutRequestId = body.stkCallback.CheckoutRequestID;

  const intent = await prisma.paymentIntent.findUnique({
    where: { checkoutRequestId },
  });

  if (!intent) {
    console.warn(`[stk] no intent for checkout id ${checkoutRequestId}`);
    return;
  }

  const cb = body.stkCallback;
  const amountItem = cb.CallbackMetadata?.Item?.find(
    (i) => i.Name === "Amount",
  );

  await handleStkCallback(
    {
      async recordEvent(event) {
        try {
          await prisma.paymentEvent.create({ data: event });
          return true;
        } catch (e) {
          if ((e as { code?: string }).code === "P2002") return false;
          throw e;
        }
      },
      async transitionIntent(id, from, to, extra) {
        const res = await prisma.paymentIntent.updateMany({
          where: { id, status: { in: from } },
          data: {
            status: to,
            ...(extra?.mpesaReceiptNumber !== undefined && {
              mpesaReceiptNumber: extra.mpesaReceiptNumber,
            }),
            ...(extra?.settledAt !== undefined && { settledAt: extra.settledAt }),
          },
        });
        return res.count === 1;
      },
      async postLedgerEntry(intent) {
        await prisma.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            tenantId: intent.tenantId,
            kind: "post_ledger_entry",
            payload: {
              intentId: intent.id,
              amountMinor: intent.amountMinor.toString(),
              customerId: intent.customerId,
            },
            idempotencyKey: `ledger:${intent.id}`,
          },
        });
      },
      async enqueue(kind, payload, key) {
        await prisma.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            tenantId: intent.tenantId,
            kind,
            payload: payload as never,
            idempotencyKey: key,
          },
        });
      },
      async releaseService(intent) {
        await prisma.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            tenantId: intent.tenantId,
            kind: "release_service",
            payload: { intentId: intent.id },
            idempotencyKey: `release:${intent.id}`,
          },
        });
      },
    },
    body,
    async () => intent,
  );
}
