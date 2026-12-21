import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import type { StkCallbackBody } from "@/lib/payments/daraja";
import { normalizePhone, toShillings } from "@/lib/payments/daraja";
import { getPrisma, setTenantContext } from "@/lib/db";

export const dynamic = "force-dynamic";

function metadataValue(body: StkCallbackBody, name: string): string | number | undefined {
  return body.stkCallback.CallbackMetadata?.Item?.find((item) => item.Name === name)?.Value;
}

/**
 * Daraja does not sign STK callbacks. Each checkout therefore receives a
 * random, per-payment bearer token in its callback URL. Only its SHA-256 hash
 * is stored; the token is never persisted in plaintext.
 */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) {
    return NextResponse.json({ error: "unauthorised callback" }, { status: 401 });
  }

  let body: StkCallbackBody;
  try {
    body = await request.json() as StkCallbackBody;
  } catch {
    return NextResponse.json({ error: "malformed callback" }, { status: 400 });
  }

  const callback = body?.stkCallback;
  if (!callback?.CheckoutRequestID || !Number.isInteger(callback.ResultCode)) {
    return NextResponse.json({ error: "malformed callback" }, { status: 400 });
  }

  const callbackTokenHash = createHash("sha256").update(token).digest("hex");
  const prisma = getPrisma();

  try {
    // This lookup reveals only the tenant key needed to enter forced RLS.
    const reference = await prisma.platformPayment.findUnique({
      where: { callbackTokenHash },
      select: { id: true, tenantId: true },
    });
    if (!reference) {
      return NextResponse.json({ error: "unknown checkout" }, { status: 404 });
    }

    await prisma.$transaction(async (tx) => {
      await setTenantContext(tx, reference.tenantId);
      const payment = await tx.platformPayment.findFirst({
        where: { id: reference.id, tenantId: reference.tenantId },
        include: {
          subscription: true,
          planVersion: true,
        },
      });
      if (!payment) throw new Error("Platform payment not found in tenant context.");

      if (payment.checkoutRequestId && payment.checkoutRequestId !== callback.CheckoutRequestID) {
        throw new Error("Callback checkout id does not match this payment.");
      }

      const externalId = `${callback.CheckoutRequestID}:${callback.ResultCode}`;
      const event = await tx.platformPaymentEvent.createMany({
        data: [{
          tenantId: payment.tenantId,
          platformPaymentId: payment.id,
          provider: "mpesa",
          eventType: callback.ResultCode === 0 ? "payment_succeeded" : "payment_failed",
          externalId,
          payload: body as unknown as Prisma.InputJsonValue,
        }],
        skipDuplicates: true,
      });
      if (event.count === 0) return; // Idempotent provider retry.

      if (payment.status === "succeeded" || payment.status === "failed" || payment.status === "cancelled") {
        return;
      }

      if (callback.ResultCode !== 0) {
        await tx.platformPayment.updateMany({
          where: { id: payment.id, status: { in: ["initiated", "pending", "unknown"] } },
          data: {
            status: "failed",
            failedAt: new Date(),
            failureReason: (callback.ResultDesc || "M-Pesa payment failed").slice(0, 500),
            checkoutRequestId: callback.CheckoutRequestID,
          },
        });
        return;
      }

      const amountValue = metadataValue(body, "Amount");
      const phoneValue = metadataValue(body, "PhoneNumber");
      const receiptValue = metadataValue(body, "MpesaReceiptNumber");
      const amount = amountValue === undefined ? NaN : Number(amountValue);
      const phone = phoneValue === undefined ? "" : normalizePhone(String(phoneValue));
      const receipt = receiptValue === undefined ? "" : String(receiptValue).trim();

      // A success ResultCode is not sufficient. Match the exact amount,
      // payer phone and receipt before crediting the platform subscription.
      if (
        !Number.isSafeInteger(amount) ||
        amount !== toShillings(payment.amountMinor) ||
        phone !== normalizePhone(payment.phone) ||
        !receipt
      ) {
        throw new Error("Successful M-Pesa callback failed amount, phone or receipt validation.");
      }

      if (payment.planVersionId !== payment.subscription.planVersionId) {
        throw new Error("Payment plan version no longer matches the workspace subscription.");
      }
      if (payment.subscription.status !== "trialing") {
        throw new Error("Payment was received but the workspace subscription is no longer trialing.");
      }

      const now = new Date();
      const periodEnd = new Date(now);
      periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);

      const activated = await tx.platformSubscription.updateMany({
        where: {
          id: payment.platformSubscriptionId,
          tenantId: payment.tenantId,
          planVersionId: payment.planVersionId,
          status: "trialing",
        },
        data: {
          status: "active",
          activatedAt: now,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
      });
      if (activated.count !== 1) {
        throw new Error("The Tenvik subscription changed before payment settlement; manual reconciliation is required.");
      }

      const updated = await tx.platformPayment.updateMany({
        where: { id: payment.id, status: { in: ["initiated", "pending", "unknown"] } },
        data: {
          status: "succeeded",
          checkoutRequestId: callback.CheckoutRequestID,
          mpesaReceiptNumber: receipt,
          settledAt: now,
          failureReason: null,
        },
      });
      if (updated.count !== 1) {
        throw new Error("The platform payment changed before settlement could commit.");
      }
      await tx.platformTrial.updateMany({
        where: { tenantId: payment.tenantId, convertedAt: null },
        data: { convertedAt: now },
      });
    });

    return NextResponse.json({ ResultCode: 0, ResultDesc: "Accepted" });
  } catch (error) {
    console.error("[platform-mpesa] callback processing failed", error);
    return NextResponse.json(
      { ResultCode: 1, ResultDesc: "Temporary processing failure" },
      { status: 500 },
    );
  }
}
