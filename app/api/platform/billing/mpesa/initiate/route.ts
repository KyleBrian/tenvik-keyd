import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  DarajaStkPushError,
  normalizePhone,
  stkPush,
  toShillings,
  type DarajaCredentials,
} from "@/lib/payments/daraja";
import { appUrlFor } from "@/lib/app-url";

export const dynamic = "force-dynamic";

const Body = z.object({
  phone: z.string().trim().min(9).max(24),
  idempotencyKey: z.string().uuid(),
});

function platformDarajaCredentials(): DarajaCredentials {
  const consumerKey = process.env.PLATFORM_MPESA_CONSUMER_KEY?.trim();
  const consumerSecret = process.env.PLATFORM_MPESA_CONSUMER_SECRET?.trim();
  const shortCode = process.env.PLATFORM_MPESA_SHORT_CODE?.trim();
  const passkey = process.env.PLATFORM_MPESA_PASSKEY?.trim();
  const env = process.env.PLATFORM_MPESA_ENVIRONMENT?.trim();

  if (!consumerKey || !consumerSecret || !shortCode || !passkey) {
    throw new Error("Tenvik platform M-Pesa credentials are not configured.");
  }
  if (env !== "sandbox" && env !== "production") {
    throw new Error("PLATFORM_MPESA_ENVIRONMENT must be sandbox or production.");
  }

  return { consumerKey, consumerSecret, shortCode, passkey, env };
}

/** Start a Tenvik subscription payment using Tenvik-owned Daraja credentials. */
export async function POST(request: Request) {
  const auth = await apiPermission("manageBilling");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const { session } = auth;

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const parsed = Body.safeParse(input);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const phone = normalizePhone(parsed.data.phone);
  if (!/^254[17]\d{8}$/.test(phone)) {
    return NextResponse.json(
      { error: "Enter a valid Kenyan mobile number." },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.stkInitiate, {
    tenantId: session.tenantId,
    account: "platform-subscription",
  });
  if (limited) return limited;

  let credentials: DarajaCredentials;
  try {
    credentials = platformDarajaCredentials();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Platform M-Pesa is not configured." },
      { status: 503 },
    );
  }

  const callbackToken = randomBytes(32).toString("base64url");
  const callbackTokenHash = createHash("sha256").update(callbackToken).digest("hex");

  const checkout = await withTenant(session.tenantId, async (tx) => {
    const subscription = await tx.platformSubscription.findFirst({
      where: { tenantId: session.tenantId, status: "trialing" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { planVersion: true },
    });
    if (!subscription) return { error: "No trialing Tenvik subscription is available for payment." } as const;

    const existing = await tx.platformPayment.findUnique({
      where: {
        tenantId_idempotencyKey: {
          tenantId: session.tenantId,
          idempotencyKey: parsed.data.idempotencyKey,
        },
      },
    });
    if (existing) {
      return {
        existing: true,
        paymentId: existing.id,
        status: existing.status,
        checkoutRequestId: existing.checkoutRequestId,
      } as const;
    }

    const amountMinor = subscription.planVersion.basePriceMinor;
    if (amountMinor <= 0n || amountMinor % 100n !== 0n) {
      return { error: "The selected Tenvik plan has an invalid M-Pesa amount." } as const;
    }

    const payment = await tx.platformPayment.create({
      data: {
        tenantId: session.tenantId,
        platformSubscriptionId: subscription.id,
        planVersionId: subscription.planVersionId,
        provider: "mpesa",
        amountMinor,
        currency: subscription.planVersion.currency,
        phone,
        status: "initiated",
        idempotencyKey: parsed.data.idempotencyKey,
        callbackTokenHash,
        metadata: {
          source: "tenvik_platform_subscription",
          planCode: subscription.planVersion.code,
          planVersion: subscription.planVersion.version,
        },
      },
      select: { id: true, amountMinor: true, currency: true },
    });

    return {
      existing: false,
      paymentId: payment.id,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      planName: subscription.planVersion.name,
    } as const;
  });

  if ("error" in checkout) {
    return NextResponse.json({ error: checkout.error }, { status: 409 });
  }
  if (checkout.existing) {
    return NextResponse.json({
      paymentId: checkout.paymentId,
      status: checkout.status,
      checkoutRequestId: checkout.checkoutRequestId,
      reused: true,
    }, { status: 200 });
  }

  if (checkout.currency !== "KES") {
    await withTenant(session.tenantId, (tx) =>
      tx.platformPayment.updateMany({
        where: { id: checkout.paymentId, status: "initiated" },
        data: { status: "failed", failureReason: "Daraja checkout only supports KES." },
      }),
    );
    return NextResponse.json({ error: "This plan cannot be paid through M-Pesa because its currency is not KES." }, { status: 409 });
  }

  try {
    const callbackUrl = new URL(appUrlFor("/api/platform/billing/mpesa/callback"));
    callbackUrl.searchParams.set("token", callbackToken);

    const result = await stkPush(credentials, {
      phone,
      amountMinor: checkout.amountMinor,
      accountReference: `TENVIK-${checkout.paymentId.slice(0, 8)}`,
      transactionDesc: `Tenvik ${checkout.planName} subscription`,
      callbackUrl: callbackUrl.toString(),
    });

    // A callback can beat this response. Never overwrite a settled payment.
    const linked = await withTenant(session.tenantId, (tx) =>
      tx.platformPayment.updateMany({
        where: { id: checkout.paymentId, status: { in: ["initiated", "unknown"] } },
        data: {
          checkoutRequestId: result.checkoutRequestId,
          merchantRequestId: result.merchantRequestId,
          status: "pending",
        },
      }),
    );
    const current = await withTenant(session.tenantId, (tx) =>
      tx.platformPayment.findFirst({
        where: { id: checkout.paymentId },
        select: { status: true, checkoutRequestId: true },
      }),
    );

    return NextResponse.json({
      paymentId: checkout.paymentId,
      status: current?.status ?? (linked.count ? "pending" : "unknown"),
      checkoutRequestId: current?.checkoutRequestId ?? result.checkoutRequestId,
    }, { status: 202 });
  } catch (error) {
    const outcome = error instanceof DarajaStkPushError ? error.outcome : "unknown";
    await withTenant(session.tenantId, (tx) =>
      tx.platformPayment.updateMany({
        where: { id: checkout.paymentId, status: { in: ["initiated", "pending", "unknown"] } },
        data: outcome === "rejected"
          ? {
              status: "failed",
              failedAt: new Date(),
              failureReason: error instanceof Error ? error.message.slice(0, 500) : "Daraja rejected the request.",
            }
          : { status: "unknown" },
      }),
    );

    const current = await withTenant(session.tenantId, (tx) =>
      tx.platformPayment.findFirst({
        where: { id: checkout.paymentId },
        select: { status: true },
      }),
    );

    return NextResponse.json({
      paymentId: checkout.paymentId,
      status: current?.status ?? "unknown",
      message: outcome === "unknown"
        ? "The payment request outcome is unknown. Check the phone and payment status before retrying."
        : "M-Pesa rejected the payment request.",
    }, { status: outcome === "unknown" ? 202 : 409 });
  }
}
