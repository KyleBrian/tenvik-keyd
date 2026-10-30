import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/lib/db";
import { portalApiSession } from "@/lib/portal/session";
import { stkPush, type DarajaCredentials } from "@/lib/payments/daraja";
import { readCredential } from "@/lib/credentials";

const Body = z.object({
  invoiceId: z.string().uuid(),
});

/**
 * Pay an invoice with M-Pesa from the customer portal.
 *
 * THE IDOR QUESTION
 * -----------------
 * The invoice id comes from the browser, so it is untrusted. It is never
 * used on its own: the lookup is scoped to the tenant AND the customer id
 * from the session. An invoice belonging to somebody else simply is not
 * found, and the request answers 404 rather than pushing a payment for it.
 *
 * There is no path here that takes an amount from the browser. The amount
 * is the invoice's own total, so a customer cannot pay one cent and have
 * the invoice marked settled.
 */
export async function POST(req: Request) {
  const session = await portalApiSession();
  if (!session) {
    return NextResponse.redirect(new URL("/portal/login", req.url));
  }

  const form = await req.formData();
  const parsed = Body.safeParse({ invoiceId: form.get("invoiceId") });

  if (!parsed.success) {
    return NextResponse.redirect(
      new URL(
        "/portal/pay?error=" +
          encodeURIComponent("That invoice could not be found."),
        req.url,
      ),
    );
  }

  const { invoiceId } = parsed.data;

  const context = await withTenant(session.tenantId, async (tx) => {
    const invoice = await tx.invoice.findFirst({
      where: {
        id: invoiceId,
        tenantId: session.tenantId,
        customerId: session.customerId,
      },
      select: {
        id: true,
        number: true,
        status: true,
        totalMinor: true,
        currency: true,
        customer: { select: { phone: true, accountNumber: true } },
        tenant: true,
      },
    });
    if (!invoice) return null;

    if (invoice.status === "paid" || invoice.status === "void") {
      return { error: "That invoice does not need paying." };
    }
    if (!invoice.customer.phone) {
      return { error: "There is no phone number on file for this account." };
    }

    const intent = await tx.paymentIntent.create({
      data: {
        tenantId: session.tenantId,
        customerId: session.customerId,
        amountMinor: invoice.totalMinor,
        currency: invoice.currency,
        phone: invoice.customer.phone,
        status: "initiated",
        metadata: {
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          accountNumber: invoice.customer.accountNumber,
          source: "customer_portal",
        },
      },
      select: { id: true },
    });

    return { invoice, intent };
  });

  if (!context) {
    // The invoice is not this customer's, or does not exist. Either way the
    // answer is the same, and neither reveals anything.
    return NextResponse.redirect(
      new URL(
        "/portal/pay?error=" +
          encodeURIComponent("That invoice could not be found."),
        req.url,
      ),
    );
  }
  if ("error" in context && typeof context.error === "string") {
    return NextResponse.redirect(
      new URL(
        "/portal/pay?error=" + encodeURIComponent(context.error),
        req.url,
      ),
    );
  }

  const { invoice, intent } = context;
  const tenant = invoice.tenant;

  if (!tenant.mpesaConsumerKey || !tenant.mpesaShortCode) {
    return NextResponse.redirect(
      new URL(
        "/portal/pay?error=" +
          encodeURIComponent("M-Pesa is not configured for this operator."),
        req.url,
      ),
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
      phone: invoice.customer.phone!,
      amountMinor: invoice.totalMinor,
      accountReference: invoice.customer.accountNumber,
      transactionDesc: `Invoice ${invoice.number}`,
      callbackUrl: `${process.env.APP_URL ?? "http://localhost:3000"}/api/payments/stk/callback`,
    });

    // The checkout request id is persisted BEFORE the browser sees the
    // response, so a callback that arrives while the request is still in
    // flight still finds its row.
    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: intent.id },
        data: { checkoutRequestId, merchantRequestId, status: "pending" },
      }),
    );

    return NextResponse.redirect(
      new URL(
        "/portal/pay?sent=1&invoice=" + encodeURIComponent(invoice.number),
        req.url,
      ),
    );
  } catch (err) {
    await withTenant(session.tenantId, (tx) =>
      tx.paymentIntent.update({
        where: { id: intent.id },
        data: { status: "failed" },
      }),
    );
    const message = err instanceof Error ? err.message : "The payment prompt failed.";
    return NextResponse.redirect(
      new URL(
        "/portal/pay?error=" + encodeURIComponent(message),
        req.url,
      ),
    );
  }
}
