import { randomUUID } from "node:crypto";
import { z } from "zod";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { withTenant } from "@/lib/db";
import { normalisePhone } from "@/lib/phone";
import { resolveHotspotTenant, resolveHotspotRouterSelection } from "@/lib/hotspot/portal";
import { enforceSubscriberAllowance } from "@/lib/platform/allowance";
import { hotspotAccessPeriod } from "@/lib/hotspot/validity";
import { encryptCredential } from "@/lib/credentials";
import { generateRadiusPassword } from "@/lib/radius/password";
import { hotspotPurchaseRadiusUsername } from "@/lib/radius/username";
import {
  DarajaStkPushError,
  stkPush,
  type DarajaCredentials,
} from "@/lib/payments/daraja";
import { readCredential } from "@/lib/credentials";
import { appUrlFor } from "@/lib/app-url";
import { priceForSalesChannel } from "@/lib/plans/pricing";

export const dynamic = "force-dynamic";

/**
 * Buy a packet on the portal.
 *
 * THE ORDER OF THINGS
 *
 * The subscription is created BEFORE the payment is pushed, with the status
 * "pending", and the payment intent points at it. That ordering matters:
 * when the money lands, the platform's release job is handed the
 * subscription id and it knows exactly which service to switch on. If the
 * order were the other way round, there would be a window in which the
 * money had arrived and nothing knew what to do with it.
 *
 * Nothing is switched on before the money arrives. The portal polls the
 * status endpoint, and the endpoint only answers "connected" once the
 * payment has actually settled.
 */

const Body = z.object({
  planId: z.string().uuid(),
  phone: z.string().min(6),
  fullName: z.string().optional(),
  routerId: z.string().uuid().optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: slug } = await params;
  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) {
    return json({ error: "this portal is not set up" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "a package and a phone number are both needed" },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const phone = normalisePhone(input.phone);
  if (phone.length < 9) {
    return json({ error: "that phone number is not complete" }, { status: 400 });
  }

  const routerSelection = await resolveHotspotRouterSelection(tenant.id, input.routerId);
  if (routerSelection.error) {
    return json({ error: routerSelection.error, reason: "router_required" }, { status: 409 });
  }
  const routerId = routerSelection.routerId;

  const limited = await limit(req, BUDGETS.stkInitiate, {
    account: phone,
    tenantId: tenant.id,
  });
  if (limited) return limited;

  // Check every prerequisite before creating a customer, subscription or
  // payment intent. Missing credentials must not leave a pending service
  // behind that can never receive an STK prompt.
  const full = await withTenant(tenant.id, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenant.id },
      select: {
        mpesaConsumerKey: true,
        mpesaConsumerSecret: true,
        mpesaShortCode: true,
        mpesaPasskey: true,
        mpesaEnvironment: true,
      },
    }),
  );

  if (
    !full?.mpesaConsumerKey ||
    !full.mpesaShortCode ||
    !full.mpesaConsumerSecret ||
    !full.mpesaPasskey
  ) {
    return json(
      { error: "M-Pesa credentials are incomplete for this operator", reason: "payment_configuration" },
      { status: 503 },
    );
  }

  const mpesaEnvironment = full.mpesaEnvironment ?? "sandbox";
  if (mpesaEnvironment !== "sandbox" && mpesaEnvironment !== "production") {
    return json(
      { error: "M-Pesa environment is not configured correctly", reason: "payment_configuration" },
      { status: 503 },
    );
  }

  let creds: DarajaCredentials;
  let callbackUrl: string;
  try {
    creds = {
      consumerKey: full.mpesaConsumerKey,
      consumerSecret: readCredential(
        tenant.id,
        "mpesa_consumer_secret",
        full.mpesaConsumerSecret,
      )!,
      shortCode: full.mpesaShortCode,
      passkey:
        readCredential(tenant.id, "mpesa_passkey", full.mpesaPasskey) ?? undefined,
      env: mpesaEnvironment,
    };
    callbackUrl = appUrlFor("/api/payments/stk/callback");
  } catch {
    return json(
      {
        error: "M-Pesa credentials or callback URL need attention",
        reason: "payment_configuration",
      },
      { status: 503 },
    );
  }
  // The plan bought from Tenvik is a limit on the book, not a label.
  const allowance = await enforceSubscriberAllowance(tenant.id);
  if (allowance.state === "over") {
    return json(
      {
        error: `This organisation is over its ${allowance.tier.name} allowance of ${allowance.limit} subscribers (${allowance.used} on the book), and the grace period has ended. Remove a subscriber or move up a plan to add another. Existing subscribers are not affected.`,
        reason: "allowance",
      },
      { status: 402 },
    );
  }

  const context = await withTenant(tenant.id, async (tx) => {
    const plan = await tx.plan.findFirst({
      where: {
        id: input.planId,
        tenantId: tenant.id,
        isActive: true,
        isHotspot: true,
        prepaidEnabled: true,
        supportsHotspot: true,
      },
      select: { id: true, name: true, priceMinor: true, prepaidPriceMinor: true, validityDays: true },
    });
    if (!plan) return { error: "that package is not available" };
    const salePriceMinor = priceForSalesChannel(plan, "prepaid");
    if (salePriceMinor <= 0n) {
      return { error: "that package cannot be bought — redeem a code instead" };
    }

    const accountNumber = `hs-${phone.replace(/\D/g, "")}`;
    let customer = await tx.customer.findFirst({
      where: { tenantId: tenant.id, accountNumber },
      select: { id: true, accountNumber: true },
    });

    if (!customer) {
      customer = await tx.customer.create({
        data: {
          tenantId: tenant.id,
          accountNumber,
          fullName:
            input.fullName?.trim() ||
            `Hotspot ${phone.replace(/\D/g, "").slice(-4)}`,
          phone: `254${phone.replace(/\D/g, "").slice(-9)}`,
          status: "active",
        },
        select: { id: true, accountNumber: true },
      });
    }

    const now = new Date();
    const expiry = hotspotAccessPeriod(now, plan.validityDays).end;
    const subscriptionId = randomUUID();
    const username = hotspotPurchaseRadiusUsername(phone, subscriptionId);
    const password = generateRadiusPassword();

    // Pending: the service exists in the books but is not switched on
    // until the money arrives. The pre-generated ID also gives this
    // purchase its own stable RADIUS username, even on repeat phone buys.
    const subscription = await tx.subscription.create({
      data: {
        id: subscriptionId,
        tenantId: tenant.id,
        customerId: customer.id,
        planId: plan.id,
        nasDeviceId: routerId,
        status: "pending",
        cycleAnchor: now,
        currentPeriodStart: now,
        currentPeriodEnd: expiry,
        radiusUsername: username,
        radiusPassword: encryptCredential(
          tenant.id,
          "radius_password",
          password,
        ),
        accessType: "hotspot",
        connectionType: "hotspot",
        autoRenew: false,
      },
      select: { id: true },
    });

    const intent = await tx.paymentIntent.create({
      data: {
        tenantId: tenant.id,
        customerId: customer.id,
        subscriptionId: subscription.id,
        amountMinor: salePriceMinor,
        currency: "KES",
        phone: `254${phone.replace(/\D/g, "").slice(-9)}`,
        status: "initiated",
        metadata: {
          source: "hotspot_portal",
          subscriptionId: subscription.id,
          planId: plan.id,
          planName: plan.name,
          accountNumber: customer.accountNumber,
          routerId,
        },
      },
      select: { id: true },
    });

    return { plan, customer, subscription, intent };
  });

  if ("error" in context && typeof context.error === "string") {
    return json({ error: context.error }, { status: 400 });
  }

  const { plan, intent, subscription } = context as {
    plan: { id: string; name: string; priceMinor: bigint; validityDays: number };
    intent: { id: string };
    subscription: { id: string };
  };



  try {
    const { checkoutRequestId, merchantRequestId } = await stkPush(creds, {
      phone: `254${phone.replace(/\D/g, "").slice(-9)}`,
      amountMinor: plan.priceMinor,
      accountReference: `hs${phone.replace(/\D/g, "").slice(-9)}`,
      transactionDesc: plan.name,
      callbackUrl,
    });

    // The callback can arrive immediately and settle this intent before
    // the STK response is persisted. Never overwrite that terminal state.
    await withTenant(tenant.id, (tx) =>
      tx.paymentIntent.updateMany({
        where: {
          id: intent.id,
          status: { in: ["initiated", "unknown"] },
        },
        data: { checkoutRequestId, merchantRequestId, status: "pending" },
      }),
    );

    return json({
      ok: true,
      intentId: intent.id,
      subscriptionId: subscription.id,
      amountMinor: plan.priceMinor.toString(),
      planName: plan.name,
    });
  } catch (err) {
    const outcome =
      err instanceof DarajaStkPushError ? err.outcome : "unknown";

    if (outcome === "unknown") {
      // A timeout or server error can happen after Daraja accepted the
      // request. Keep the intent open for a late callback and do not invite
      // the customer to send a second payment.
      await withTenant(tenant.id, (tx) =>
        tx.paymentIntent.updateMany({
          where: {
            id: intent.id,
            status: { in: ["initiated", "pending"] },
          },
          data: { status: "unknown" },
        }),
      );

      return json(
        {
          ok: true,
          status: "unknown",
          intentId: intent.id,
          subscriptionId: subscription.id,
          message:
            "We could not confirm whether M-Pesa accepted the request. Check your phone and do not start another payment yet.",
        },
        { status: 202 },
      );
    }

    // Only a definitive rejection may close the pending service. The
    // conditional intent transition prevents a late successful callback
    // from being overwritten if it already won the race.
    await withTenant(tenant.id, async (tx) => {
      const failed = await tx.paymentIntent.updateMany({
        where: {
          id: intent.id,
          status: { in: ["initiated", "pending"] },
        },
        data: { status: "failed" },
      });

      if (failed.count === 1) {
        await tx.subscription.updateMany({
          where: {
            id: subscription.id,
            tenantId: tenant.id,
            status: "pending",
          },
          data: {
            status: "cancelled",
            endedAt: new Date(),
            autoRenew: false,
          },
        });
      }
    });

    return json(
      {
        error:
          err instanceof Error
            ? err.message
            : "the payment prompt was rejected",
      },
      { status: 409 },
    );
  }
}
