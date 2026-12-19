/**
 * Top-up from the customer portal.
 *
 * WHY THIS IS THE HIGHEST-VALUE FEATURE IN THE PORTAL
 *
 * The money is already moving. The platform already takes an M-Pesa
 * payment, already posts it to the ledger, and already credits the
 * account. A top-up is the same machinery pointed at a different target:
 * credit the account instead of settling an invoice.
 *
 * And it changes what a subscriber does. Without it, a customer who has
 * used their data wants more, and the only way to get it is to ring the
 * office, wait on a line, and hand over a phone number. With it, the
 * customer buys their own data at 11pm on a Sunday, and the operator's
 * support line stops being the upgrade mechanism.
 *
 * THE AMOUNT COMES FROM THE PLAN CATALOGUE, NOT THE BROWSER
 *
 * This is the important part, and it is the same rule the invoice
 * payment follows.
 *
 * The browser sends WHICH bundle it wants, not HOW MUCH it costs. The
 * price is looked up from the tenant's own plan list. If the browser
 * could send an amount, a customer could top up KES 100 and be credited
 * KES 10,000, and the ledger would record the difference as a debt that
 * the customer did not agree to.
 *
 * So: the plan's id comes from the browser, and everything else — the
 * price, the validity, the data cap — comes from the database, scoped to
 * the tenant. A plan from another operator is not found, so it cannot be
 * bought.
 *
 * WHAT THE MONEY BUYS
 *
 * A top-up is either:
 *
 *   - CREDIT, which reduces the amount owed, or
 *   - A BUNDLE, which extends the subscription's data allowance.
 *
 * The distinction matters for the invoice. A credit reduces what the next
 * invoice says; a bundle adds to what the subscriber is entitled to this
 * period. Both are recorded as a payment intent with a reason, so the
 * ledger and the arrears screen can tell them apart later.
 *
 * The platform does not silently pick one. The customer picks, and the
 * screen says which is which.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/lib/db";
import { portalApiSession } from "@/lib/portal/session";
import { stkPush, type DarajaCredentials } from "@/lib/payments/daraja";
import { readCredential } from "@/lib/credentials";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { seeOther } from "@/lib/http";
import { appUrlFor } from "@/lib/app-url";
import { priceForSalesChannel } from "@/lib/plans/pricing";

export const dynamic = "force-dynamic";

const Body = z.object({
  /** The plan being bought. The PRICE is looked up, never sent. */
  planId: z.string().uuid(),
  /** "credit" reduces the amount owed; "bundle" extends the allowance. */
  kind: z.enum(["credit", "bundle"]).default("credit"),
});

/**
 * The redirect back to the portal.
 */
function back(req: Request, params: Record<string, string>): NextResponse {
  const url = new URL("/portal/topup", req.url);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return seeOther(url);
}

export async function POST(req: Request) {
  const session = await portalApiSession();
  if (!session) {
    return seeOther(new URL("/portal/login", req.url));
  }

  // An STK push costs the operator money. This endpoint is limited per
  // account and per address, exactly like the operator's own.
  const limited = await limit(req, BUDGETS.stkInitiate, {
    account: session.customerId,
  });
  if (limited) return limited;

  const form = await req.formData();
  const parsed = Body.safeParse({
    planId: form.get("planId"),
    kind: form.get("kind") ?? "credit",
  });

  if (!parsed.success) {
    return back(req, {
      error: "That top-up could not be started. Please try again.",
    });
  }

  const { planId, kind } = parsed.data;

  const context = await withTenant(session.tenantId, async (tx) => {
    // The plan is looked up inside the tenant's own scope. A plan id from
    // another operator is not found, so it cannot be bought here.
    const plan = await tx.plan.findFirst({
      where: { id: planId, tenantId: session.tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        priceMinor: true,
        prepaidPriceMinor: true,
        recurringEnabled: true,
        prepaidEnabled: true,
        supportsHotspot: true,
        supportsPppoe: true,
        downloadKbps: true,
        uploadKbps: true,
        dataCapBytes: true,
        sessionTimeoutSeconds: true,
      },
    });

    if (!plan) return { error: "That plan is not available." };
    const customer = await tx.customer.findFirst({
      where: { id: session.customerId, tenantId: session.tenantId },
      select: { id: true, phone: true, accountNumber: true, fullName: true },
    });

    if (!customer) return { error: "That account could not be found." };
    if (!customer.phone) {
      return {
        error:
          "There is no phone number on file for this account, so a " +
          "payment cannot be requested.",
      };
    }

    const subscription = await tx.subscription.findFirst({
      where: {
        tenantId: session.tenantId,
        customerId: customer.id,
        status: { in: ["active", "grace"] },
      },
      orderBy: { currentPeriodEnd: "desc" },
      select: { accessType: true },
    });
    if (kind === "bundle") {
      if (!plan.prepaidEnabled) {
        return { error: "That package is not available for prepaid bundles." };
      }
      if (!subscription) {
        return { error: "An active subscription is required to buy a data bundle." };
      }
      const accessSupported = subscription.accessType === "hotspot"
        ? plan.supportsHotspot
        : plan.supportsPppoe;
      if (!accessSupported) {
        return { error: "That package does not support this subscription's access method." };
      }
    }

    const salePlan = {
      ...plan,
      priceMinor: priceForSalesChannel(
        plan,
        kind === "bundle" || !plan.recurringEnabled ? "prepaid" : "recurring",
      ),
    };

    const tenant = await tx.tenant.findUnique({
      where: { id: session.tenantId },
      select: {
        id: true,
        name: true,
        mpesaEnvironment: true,
        mpesaShortCode: true,
        mpesaConsumerKey: true,
        mpesaConsumerSecret: true,
        mpesaPasskey: true,
      },
    });

    if (!tenant) return { error: "That account could not be found." };

    // The payment intent is created BEFORE the STK push, so a callback
    // that arrives while the push is still in flight still finds its row.
    const intent = await tx.paymentIntent.create({
      data: {
        tenantId: session.tenantId,
        customerId: customer.id,
        amountMinor: salePlan.priceMinor,
        currency: "KES",
        phone: customer.phone,
        status: "initiated",
        metadata: {
          reason: kind === "bundle" ? "topup_bundle" : "topup_credit",
          planId: plan.id,
          planName: plan.name,
          accountNumber: customer.accountNumber,
          source: "customer_portal",
        },
      },
      select: { id: true },
    });

    return { plan: salePlan, customer, tenant, intent };
  });

  if (!context) {
    return back(req, { error: "That plan is not available." });
  }
  // The guard checks the type as well as the presence, because the
  // successful branch does not have an `error` key and TypeScript cannot
  // narrow a union on the `in` operator alone when one member's key is
  // optional.
  if ("error" in context && typeof context.error === "string") {
    return back(req, { error: context.error });
  }

  const { plan, customer, tenant, intent } = context;

  if (!tenant.mpesaConsumerKey || !tenant.mpesaShortCode) {
    return back(req, {
      error: "M-Pesa is not configured for this operator.",
    });
  }

  const creds: DarajaCredentials = {
    consumerKey: tenant.mpesaConsumerKey,
    consumerSecret: readCredential(
      tenant.id,
      "mpesa_consumer_secret",
      tenant.mpesaConsumerSecret,
    )!,
    shortCode: tenant.mpesaShortCode,
    passkey:
      readCredential(tenant.id, "mpesa_passkey", tenant.mpesaPasskey) ?? "",
    env: tenant.mpesaEnvironment === "production" ? "production" : "sandbox",
  };

  try {
    const { checkoutRequestId, merchantRequestId } = await stkPush(creds, {
      phone: customer.phone!,
      amountMinor: plan.priceMinor,
      accountReference: customer.accountNumber,
      transactionDesc: `Top-up: ${plan.name}`,
      callbackUrl: appUrlFor("/api/payments/stk/callback"),
    });

    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: intent.id },
        data: { checkoutRequestId, merchantRequestId, status: "pending" },
      }),
    );

    return back(req, {
      sent: "1",
      plan: plan.name,
      amount: plan.priceMinor.toString(),
    });
  } catch (err) {
    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: "failed" },
      }),
    );

    const message =
      err instanceof Error ? err.message : "The payment prompt failed.";

    return back(req, { error: message });
  }
}
