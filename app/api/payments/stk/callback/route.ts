import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import type { StkCallbackBody } from "@/lib/payments/daraja";
import { handleStkCallback } from "@/lib/payments/settle";
import { getPrisma, setTenantContext } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import { normalisePhone } from "@/lib/phone";
import { selectUniqueStkIntentCandidate } from "@/lib/payments/stk-callback";

export const dynamic = "force-dynamic";

/**
 * STK push callback.
 *
 * Acknowledge only after the callback event, payment transition and follow-up
 * jobs have committed together. If processing fails, return a retryable
 * response; the transaction rolls back so a provider retry can safely run it.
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

  try {
    await processCallback(body);
    return NextResponse.json({ ResultCode: 0, ResultDesc: "Accepted" });
  } catch (err) {
    console.error("[stk] callback processing failed", err);
    return NextResponse.json(
      { ResultCode: 1, ResultDesc: "Temporary processing failure" },
      { status: 500 },
    );
  }
}

/**
 * Resolve a callback that arrived before the STK response's checkout id was
 * persisted. The fallback is deliberately strict: callback phone and amount
 * must identify exactly one recent, still-open intent. Phone alone is never
 * enough, and ambiguous candidates are left for reconciliation.
 */
type StkIntentResolution = {
  id: string;
  tenantId: string;
  needsCheckoutLink: boolean;
};

/**
 * Resolve the intent by provider checkout id. When the callback wins the race
 * against the STK HTTP response, use phone + amount to find exactly one
 * recent open intent. The cross-tenant lookup returns only an intent id and
 * tenant id; all tenant-owned reads and writes happen after setTenantContext.
 */
async function findIntentForCallback(
  prisma: Prisma.TransactionClient,
  body: StkCallbackBody,
): Promise<StkIntentResolution | null> {
  const checkoutRequestId = body.stkCallback.CheckoutRequestID;
  const exact = await prisma.paymentIntent.findUnique({
    where: { checkoutRequestId },
    select: { id: true, tenantId: true },
  });
  if (exact) return { ...exact, needsCheckoutLink: false };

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
        { metadata: { path: ["source"], equals: "customer_portal" } },
      ],
      createdAt: { gte: new Date(Date.now() - 15 * 60 * 1000) },
    },
    select: {
      id: true,
      tenantId: true,
      amountMinor: true,
    },
  });

  const candidate = selectUniqueStkIntentCandidate(candidates, amount);
  if (!candidate) return null;

  return {
    id: candidate.id,
    tenantId: candidate.tenantId,
    needsCheckoutLink: true,
  };
}

async function processCallback(body: StkCallbackBody) {
  const prisma = getPrisma();
  const checkoutRequestId = body.stkCallback.CheckoutRequestID;

  const processed = await prisma.$transaction(async (tx) => {
    const resolution = await findIntentForCallback(tx, body);

    if (!resolution) {
      // Do not acknowledge an unmatched callback. A fast failure callback
      // may arrive before the STK HTTP response persists its checkout id;
      // returning 5xx lets the provider retry after that link is stored.
      throw new Error(`No matching payment intent for STK checkout ${checkoutRequestId}`);
    }

    // Resolve the one cross-tenant key first, then switch into the owning
    // tenant's forced-RLS context before reading or changing business data.
    await setTenantContext(tx, resolution.tenantId);

    if (resolution.needsCheckoutLink) {
      await tx.paymentIntent.updateMany({
        where: {
          id: resolution.id,
          tenantId: resolution.tenantId,
          checkoutRequestId: null,
          status: { in: ["initiated", "pending", "unknown"] },
        },
        data: { checkoutRequestId },
      });
    }

    const intent = await tx.paymentIntent.findFirst({
      where: { id: resolution.id, tenantId: resolution.tenantId },
    });
    if (!intent || intent.checkoutRequestId !== checkoutRequestId) {
      throw new Error(`STK checkout ${checkoutRequestId} could not be linked to its resolved payment intent`);
    }

    const outcome = await handleStkCallback(
      {
        async recordEvent(event) {
          const inserted = await tx.paymentEvent.createMany({
            data: [event],
            skipDuplicates: true,
          });
          return inserted.count === 1;
        },
        async transitionIntent(id, from, to, extra) {
          const res = await tx.paymentIntent.updateMany({
            where: { id, tenantId: resolution.tenantId, status: { in: from } },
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
        async postLedgerEntry(payment) {
          await tx.jobQueue.createMany({
            data: [{
              id: crypto.randomUUID(),
              tenantId: payment.tenantId,
              kind: "post_ledger_entry",
              payload: {
                intentId: payment.id,
                amountMinor: payment.amountMinor.toString(),
                customerId: payment.customerId,
              },
              idempotencyKey: `ledger:${payment.id}`,
            }],
            skipDuplicates: true,
          });
        },
        async applyPayment(payment) {
          await tx.jobQueue.createMany({
            data: [{
              id: crypto.randomUUID(),
              tenantId: payment.tenantId,
              kind: "apply_payment",
              payload: { intentId: payment.id },
              idempotencyKey: `apply:${payment.id}`,
            }],
            skipDuplicates: true,
          });
        },
        async enqueue(kind, payload, key) {
          await tx.jobQueue.createMany({
            data: [{
              id: crypto.randomUUID(),
              tenantId: resolution.tenantId,
              kind,
              payload: payload as Prisma.InputJsonValue,
              idempotencyKey: key,
            }],
            skipDuplicates: true,
          });
        },
        async releaseService(payment) {
          await tx.jobQueue.createMany({
            data: [{
              id: crypto.randomUUID(),
              tenantId: payment.tenantId,
              kind: "release_service",
              payload: { intentId: payment.id },
              idempotencyKey: `release:${payment.id}`,
            }],
            skipDuplicates: true,
          });
        },
      },
      body,
      async () => intent,
    );

    return {
      outcome,
      settledIntent: outcome.status === "settled" ? intent : null,
    };
  });

  // Webhook delivery is a notification, not part of settling the money.
  // Emit it after the payment transaction commits so a webhook failure cannot
  // roll back a settled payment or strand its ledger/provisioning jobs.
  if (processed.outcome?.status === "settled" && processed.settledIntent) {
    await emitEvent(processed.settledIntent.tenantId, "payment.received", {
      paymentIntentId: processed.settledIntent.id,
      customerId: processed.settledIntent.customerId,
      amountMinor: processed.settledIntent.amountMinor.toString(),
      currency: "KES",
    });
  }

  return processed.outcome;
}
