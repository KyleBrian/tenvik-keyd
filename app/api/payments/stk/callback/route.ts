import { NextResponse } from "next/server";
import type { StkCallbackBody } from "@/lib/payments/daraja";
import { handleStkCallback } from "@/lib/payments/settle";
import { getPrisma } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import { normalisePhone } from "@/lib/phone";
import { selectUniqueStkIntentCandidate } from "@/lib/payments/stk-callback";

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

/**
 * Resolve a callback that arrived before the STK response's checkout id was
 * persisted. The fallback is deliberately strict: callback phone and amount
 * must identify exactly one recent, still-open intent. Phone alone is never
 * enough, and ambiguous candidates are left for reconciliation.
 */
async function findIntentForCallback(
  prisma: ReturnType<typeof getPrisma>,
  body: StkCallbackBody,
) {
  const checkoutRequestId = body.stkCallback.CheckoutRequestID;
  const exact = await prisma.paymentIntent.findUnique({
    where: { checkoutRequestId },
  });
  if (exact) return exact;

  const items = body.stkCallback.CallbackMetadata?.Item ?? [];
  const phoneValue = items.find((item) => item.Name === "PhoneNumber")?.Value;
  const amountValue = items.find((item) => item.Name === "Amount")?.Value;
  if (phoneValue === undefined || amountValue === undefined) return null;

  const phone = normalisePhone(String(phoneValue));
  const amount = Number(amountValue);
  if (!phone || !Number.isSafeInteger(amount) || amount <= 0) return null;

  const candidates = await prisma.paymentIntent.findMany({
    where: {
      phone,
      status: { in: ["initiated", "pending", "unknown"] },
      checkoutRequestId: null,
      OR: [
        { metadata: { path: ["source"], equals: "hotspot_portal" } },
        { metadata: { path: ["source"], equals: "staff_console" } },
      ],
      createdAt: { gte: new Date(Date.now() - 15 * 60 * 1000) },
    },
    select: {
      id: true,
      amountMinor: true,
    },
  });

  const candidate = selectUniqueStkIntentCandidate(candidates, amount);
  if (!candidate) return null;
  try {
    await prisma.paymentIntent.updateMany({
      where: {
        id: candidate.id,
        checkoutRequestId: null,
        status: { in: ["initiated", "pending", "unknown"] },
      },
      data: { checkoutRequestId },
    });
  } catch (error) {
    // A competing callback or the original request may have linked this id.
    // The exact lookup below decides whether it now belongs to this intent.
    if ((error as { code?: string }).code !== "P2002") throw error;
  }

  return prisma.paymentIntent.findUnique({
    where: { checkoutRequestId },
  });
}

async function processCallback(body: StkCallbackBody) {
  const prisma = getPrisma();
  const checkoutRequestId = body.stkCallback.CheckoutRequestID;

  const intent = await findIntentForCallback(prisma, body);

  if (!intent) {
    console.warn(`[stk] no intent for checkout id ${checkoutRequestId}`);
    return;
  }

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
        /*
         * The money has arrived, so tell the operator's endpoints.
         *
         * This is the point in the flow where a payment is definitely being
         * recorded — not merely attempted — which is what makes it the right
         * trigger for `payment.received`.
         *
         * It is deliberately NOT inside a transaction: `emitEvent` opens its
         * own tenant transaction, and nesting one inside another would run it
         * on a second connection while this one still holds locks.
         *
         * It cannot throw: `emitEvent` catches everything and returns a count.
         * A webhook that fails must never fail a payment — the money moving is
         * the fact and the notification is the courtesy. Without this call the
         * whole webhook feature would exist and never fire, which is the
         * failure mode this codebase already wrote down once for the job
         * queue: every handler registered, and nothing enqueued.
         */
        await emitEvent(intent.tenantId, "payment.received", {
          paymentIntentId: intent.id,
          customerId: intent.customerId,
          amountMinor: intent.amountMinor.toString(),
          currency: "KES",
        });
      },
      /**
       * The money onto the account.
       *
       * The ledger says the money is in the bank. This says which bills it
       * settled and what is left over as credit — the same step the
       * paybill does, so a customer who pays from the portal and a customer
       * who pays by paybill end up in the same state.
       */
      async applyPayment(intent) {
        await prisma.jobQueue.create({
          data: {
            id: crypto.randomUUID(),
            tenantId: intent.tenantId,
            kind: "apply_payment",
            payload: { intentId: intent.id },
            idempotencyKey: `apply:${intent.id}`,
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
