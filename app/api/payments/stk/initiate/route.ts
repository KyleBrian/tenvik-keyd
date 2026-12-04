import { NextResponse } from "next/server";
import { z } from "zod";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  DarajaStkPushError,
  stkPush,
  type DarajaCredentials,
} from "@/lib/payments/daraja";
import { readCredential } from "@/lib/credentials";
import { appUrlFor } from "@/lib/app-url";

const Body = z.object({
  subscriptionId: z.string().uuid(),
  amountMinor: z.string().regex(/^\d{1,18}$/).optional(),
});

/** Initiate an operator-triggered STK push without losing callback races. */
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

    const amountMinor =
      parsed.data.amountMinor === undefined
        ? sub.plan.priceMinor
        : BigInt(parsed.data.amountMinor);
    if (amountMinor <= 0n) return { error: "Payment amount must be greater than zero" };

    const intent = await tx.paymentIntent.create({
      data: {
        tenantId: session.tenantId,
        customerId: sub.customerId,
        amountMinor,
        currency: "KES",
        phone: sub.customer.phone,
        status: "initiated",
        metadata: {
          source: "staff_console",
          subscriptionId: sub.id,
          accountNumber: sub.customer.accountNumber,
        },
      },
      select: { id: true },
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

  // Configuration/decryption failures happen before a provider request.
  // Record them as definitive failures instead of leaving an initiated intent
  // that looks like a payment prompt may still be outstanding.
  let creds: DarajaCredentials;
  let callbackUrl: string;
  try {
    if (
      !tenant.mpesaConsumerKey ||
      !tenant.mpesaConsumerSecret ||
      !tenant.mpesaShortCode ||
      !tenant.mpesaPasskey
    ) {
      throw new Error("M-Pesa credentials are incomplete for this operator");
    }

    const environment = tenant.mpesaEnvironment ?? "sandbox";
    if (environment !== "sandbox" && environment !== "production") {
      throw new Error("M-Pesa environment is not configured correctly");
    }

    creds = {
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
      env: environment,
    };
    if (!creds.consumerSecret || !creds.passkey) {
      throw new Error("M-Pesa credentials could not be decrypted");
    }
    callbackUrl = appUrlFor("/api/payments/stk/callback");
  } catch (error) {
    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.updateMany({
        where: { id: intent.id, status: "initiated" },
        data: { status: "failed" },
      }),
    );
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "M-Pesa configuration needs attention",
      },
      { status: 503 },
    );
  }

  try {
    const { checkoutRequestId, merchantRequestId } = await stkPush(creds, {
      phone: sub.customer.phone!,
      amountMinor,
      accountReference: sub.customer.accountNumber,
      transactionDesc: `${sub.plan.name} — ${sub.customer.accountNumber}`,
      callbackUrl,
    });

    // A fast callback may already have linked and settled this intent.
    // Only an open intent may be moved to pending; never overwrite success
    // or failure with the later HTTP response from Daraja.
    const linked = await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.updateMany({
        where: {
          id: intent.id,
          status: { in: ["initiated", "unknown"] },
        },
        data: {
          checkoutRequestId,
          merchantRequestId,
          status: "pending",
        },
      }),
    );

    const current = linked.count === 1
      ? { status: "pending", checkoutRequestId }
      : await withTenant(session.tenantId, (tx) =>
          tx.paymentIntent.findFirst({
            where: { id: intent.id, tenantId: session.tenantId },
            select: { status: true, checkoutRequestId: true },
          }),
        );

    return NextResponse.json({
      intentId: intent.id,
      checkoutRequestId: current?.checkoutRequestId ?? checkoutRequestId,
      status: current?.status ?? "unknown",
    });
  } catch (err) {
    const outcome =
      err instanceof DarajaStkPushError ? err.outcome : "unknown";

    if (outcome === "unknown") {
      // A timeout or server error may happen after Daraja accepted the
      // request. Keep the intent reconcilable and do not invite a second push.
      await withTenant(session.tenantId, (tx) =>
        tx.paymentIntent.updateMany({
          where: {
            id: intent.id,
            status: { in: ["initiated", "pending"] },
          },
          data: { status: "unknown" },
        }),
      );

      const current = await withTenant(session.tenantId, (tx) =>
        tx.paymentIntent.findFirst({
          where: { id: intent.id, tenantId: session.tenantId },
          select: { status: true },
        }),
      );
      return NextResponse.json(
        {
          ok: true,
          status: current?.status ?? "unknown",
          intentId: intent.id,
          message:
            "We could not confirm whether M-Pesa accepted the request. Check the customer's phone and reconcile this payment before trying again.",
        },
        { status: 202 },
      );
    }

    // Only a definitive provider rejection closes the intent. A callback
    // that already settled it wins because this update is conditional.
    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.updateMany({
        where: {
          id: intent.id,
          status: { in: ["initiated", "pending", "unknown"] },
        },
        data: { status: "failed" },
      }),
    );

    const current = await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.findFirst({
        where: { id: intent.id, tenantId: session.tenantId },
        select: { status: true },
      }),
    );

    if (current?.status === "success") {
      return NextResponse.json({
        ok: true,
        intentId: intent.id,
        status: "success",
      });
    }

    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "STK push was rejected",
        intentId: intent.id,
        status: current?.status ?? "failed",
      },
      { status: 409 },
    );
  }
}
