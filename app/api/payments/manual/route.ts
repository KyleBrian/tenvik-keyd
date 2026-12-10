import { NextResponse } from "next/server";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { auditContext, writeAudit } from "@/lib/audit";
import { emitEventInTx } from "@/lib/webhooks";
import { formatMoney } from "@/lib/analytics";

/**
 * Record a payment the operator has already taken.
 *
 * Cash at the counter, a bank transfer, or an M-Pesa code read off the
 * customer's phone. The money has arrived; this endpoint writes the fact
 * down.
 *
 * It writes the same rows an M-Pesa callback writes, in the same order, so
 * the ledger and the invoice allocations cannot tell a hand-recorded
 * payment from a provider-confirmed one:
 *
 *   1. the intent, already settled, with the receipt if there is one;
 *   2. the event that a provider would have sent, keyed `manual:<id>` so a
 *      retried request cannot credit the account twice;
 *   3. the three jobs the callback enqueues — post the ledger entry, apply
 *      the money to the bills, release the service.
 *
 * A manual record does not call Safaricom. That is /api/payments/stk/initiate.
 */

const Body = z.object({
  subscriptionId: z.string().uuid(),
  // Shillings as a string, like every other amount in a request body.
  amountMinor: z.string().regex(/^\d{1,18}$/),
  method: z.enum(["cash", "mpesa", "bank"]).default("cash"),
  reference: z.string().trim().max(64).optional(),
  note: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  const auth = await apiPermission("manageBilling");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  let raw: unknown;
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    raw = await request.json().catch(() => ({}));
  } else {
    const form = await request.formData();
    raw = {
      subscriptionId: form.get("subscriptionId"),
      amountMinor: form.get("amountMinor"),
      method: form.get("method") ?? undefined,
      reference: form.get("reference") ?? undefined,
      note: form.get("note") ?? undefined,
    };
  }

  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Give a customer and an amount in shillings." },
      { status: 400 },
    );
  }

  const { subscriptionId, method, reference, note } = parsed.data;
  const amountMinor = BigInt(parsed.data.amountMinor);

  if (amountMinor <= 0n) {
    return NextResponse.json(
      { error: "The amount must be more than zero." },
      { status: 400 },
    );
  }

  const now = new Date();

  const written = await withTenant(session.tenantId, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: session.tenantId },
      include: { customer: true, plan: true },
    });
    if (!subscription) return null;

    const intent = await tx.paymentIntent.create({
      data: {
        tenantId: session.tenantId,
        customerId: subscription.customerId,
        subscriptionId: subscription.id,
        amountMinor,
        currency: "KES",
        phone: subscription.customer.phone,
        status: "success",
        settledAt: now,
        mpesaReceiptNumber:
          method === "mpesa" && reference ? reference : null,
        metadata: {
          source: "staff_manual",
          method,
          recordedBy: session.email,
          ...(reference ? { reference } : {}),
          ...(note ? { note } : {}),
        },
      },
      select: { id: true, customerId: true, amountMinor: true },
    });

    await tx.paymentEvent.create({
      data: {
        tenantId: session.tenantId,
        paymentIntentId: intent.id,
        provider: "manual",
        eventType: "settled",
        externalId: `manual:${intent.id}`,
        payload: {
          method,
          amountMinor: intent.amountMinor.toString(),
          currency: "KES",
          recordedBy: session.email,
          ...(reference ? { reference } : {}),
        },
        receivedAt: now,
      },
    });

    await tx.jobQueue.createMany({
      data: [
        {
          id: crypto.randomUUID(),
          tenantId: session.tenantId,
          kind: "post_ledger_entry",
          payload: {
            intentId: intent.id,
            amountMinor: intent.amountMinor.toString(),
            customerId: intent.customerId,
          },
          idempotencyKey: `ledger:${intent.id}`,
        },
        {
          id: crypto.randomUUID(),
          tenantId: session.tenantId,
          kind: "apply_payment",
          payload: { intentId: intent.id },
          idempotencyKey: `apply:${intent.id}`,
        },
        {
          id: crypto.randomUUID(),
          tenantId: session.tenantId,
          kind: "release_service",
          payload: { intentId: intent.id },
          idempotencyKey: `release:${intent.id}`,
        },
      ],
      skipDuplicates: true,
    });

    // A receipt the operator can quote back to the customer, in the same
    // transaction as the money so the two cannot disagree.
    const receipt = {
      id: intent.id,
      customerName: subscription.customer.fullName,
      accountNumber: subscription.customer.accountNumber,
      planName: subscription.plan.name,
      amount: formatMoney(amountMinor),
      method,
      reference: reference ?? null,
    };

    // The audit row commits with the money, not after it.
    await writeAudit(
      tx,
      auditContext(session, request),
      "payment.settled",
      "payment_intent",
      intent.id,
      {
        after: {
          amountMinor: amountMinor.toString(),
          method,
          source: "staff_manual",
          recordedBy: session.email,
        },
      },
    );

    await emitEventInTx(tx, session.tenantId, "payment.received", {
      paymentIntentId: intent.id,
      customerId: intent.customerId,
      amountMinor: amountMinor.toString(),
      currency: "KES",
      method,
    });

    return receipt;
  });

  if (!written) {
    return NextResponse.json(
      { error: "That subscription is not in this organisation." },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true, payment: written });
}
