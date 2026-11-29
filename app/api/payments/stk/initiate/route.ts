import { NextResponse } from "next/server";
import { z } from "zod";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { stkPush, type DarajaCredentials } from "@/lib/payments/daraja";
import { readCredential } from "@/lib/credentials";
import { appUrlFor } from "@/lib/app-url";

const Body = z.object({
  subscriptionId: z.string().uuid(),
  amountMinor: z.string().optional(),
});

/**
 * Initiate an STK push.
 *
 * The checkout request id is persisted BEFORE the browser sees a response, so
 * a callback that arrives while the request is still in flight still finds its
 * row. Losing that race means an unmatchable payment.
 */
export async function POST(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const form = await req.formData();
  const parsed = Body.safeParse({
    subscriptionId: form.get("subscriptionId"),
    amountMinor: form.get("amountMinor") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const { subscriptionId } = parsed.data;

  // AN STK PUSH COSTS THE OPERATOR MONEY. Every push is a billed message
  // to Safaricom's API. So this endpoint is limited per subscription and
  // per address: five a minute per subscription is generous for a
  // customer retrying a push that failed to connect, and thirty a minute
  // per address stops a spray.
  //
  // Without this, a single authenticated staff account — or a leaked
  // session cookie — becomes a way to spend the operator's money one push
  // at a time.
  const limited = await limit(req, BUDGETS.stkInitiate, {
    tenantId: session.tenantId,
    account: subscriptionId,
  });
  if (limited) return limited;

  const context = await withTenant(session.tenantId, async (tx) => {
    const sub = await tx.subscription.findFirst({
      where: { id: subscriptionId, tenantId: session.tenantId },
      include: { customer: true, plan: true, tenant: true },
    });
    if (!sub) return null;
    if (!sub.customer.phone) return { error: "Customer has no phone number" };

    const amountMinor = parsed.data.amountMinor
      ? BigInt(parsed.data.amountMinor)
      : sub.plan.priceMinor;

    const intent = await tx.paymentIntent.create({
      data: {
        tenantId: session.tenantId,
        customerId: sub.customerId,
        amountMinor,
        currency: "KES",
        phone: sub.customer.phone,
        status: "initiated",
        metadata: {
          subscriptionId: sub.id,
          accountNumber: sub.customer.accountNumber,
        },
      },
    });

    return { sub, intent, amountMinor };
  });

  if (!context) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if ("error" in context) {
    return NextResponse.json({ error: context.error }, { status: 400 });
  }

  const { sub, intent, amountMinor } = context;
  const tenant = sub.tenant;

  if (!tenant.mpesaConsumerKey || !tenant.mpesaShortCode) {
    return NextResponse.json(
      { error: "M-Pesa is not configured for this operator" },
      { status: 400 },
    );
  }

  // The secret and the passkey are decrypted on the way out. They are
  // stored encrypted with APP_ENCRYPTION_KEY, bound to this tenant and
  // column, so a value copied into another operator's row cannot be read.
  const creds: DarajaCredentials = {
    consumerKey: tenant.mpesaConsumerKey,
    consumerSecret: readCredential(
      tenant.id,
      "mpesa_consumer_secret",
      tenant.mpesaConsumerSecret,
    )!,
    shortCode: tenant.mpesaShortCode,
    passkey:
      readCredential(tenant.id, "mpesa_passkey", tenant.mpesaPasskey) ??
      undefined,
    env: (tenant.mpesaEnvironment as "sandbox" | "production") ?? "sandbox",
  };

  try {
    const { checkoutRequestId, merchantRequestId } = await stkPush(creds, {
      phone: sub.customer.phone!,
      amountMinor,
      accountReference: sub.customer.accountNumber,
      transactionDesc: `${sub.plan.name} — ${sub.customer.accountNumber}`,
      callbackUrl: appUrlFor("/api/payments/stk/callback"),
    });

    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: intent.id },
        data: {
          checkoutRequestId,
          merchantRequestId,
          status: "pending",
        },
      }),
    );

    return NextResponse.json({
      intentId: intent.id,
      checkoutRequestId,
      status: "pending",
    });
  } catch (err) {
    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: "failed" },
      }),
    );
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "STK push failed" },
      { status: 502 },
    );
  }
}
