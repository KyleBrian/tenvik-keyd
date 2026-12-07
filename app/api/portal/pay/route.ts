import { z } from "zod";
import { withTenant } from "@/lib/db";
import { portalApiSession } from "@/lib/portal/session";
import { stkPush, type DarajaCredentials } from "@/lib/payments/daraja";
import { readCredential } from "@/lib/credentials";
import { seeOther } from "@/lib/http";
import { appUrlFor } from "@/lib/app-url";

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
 * is the unpaid remainder stored on the invoice, so a part-paid customer
 * is not charged the original total a second time.
 */
export async function POST(req: Request) {
  const session = await portalApiSession();
  if (!session) {
    return seeOther(new URL("/portal/login", req.url));
  }

  const form = await req.formData();
  const parsed = Body.safeParse({ invoiceId: form.get("invoiceId") });

  if (!parsed.success) {
    return seeOther(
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
        amountPaidMinor: true,
        currency: true,
        customer: { select: { phone: true, accountNumber: true } },
        tenant: true,
      },
    });
    if (!invoice) return null;

    if (invoice.status === "paid" || invoice.status === "void") {
      return { error: "That invoice does not need paying." };
    }
    const remainingMinor = invoice.totalMinor - invoice.amountPaidMinor;
    if (remainingMinor <= 0n) {
      return { error: "That invoice is already settled." };
    }
    const oldestOutstanding = await tx.invoice.findFirst({
      where: {
        tenantId: session.tenantId,
        customerId: session.customerId,
        status: { in: ["open", "overdue"] },
      },
      orderBy: [{ dueAt: "asc" }, { issuedAt: "asc" }],
      select: { id: true },
    });
    if (oldestOutstanding?.id !== invoice.id) {
      return { error: "Payments are applied to the oldest outstanding invoice first. Please select that invoice to continue." };
    }
    if (!invoice.customer.phone) {
      return { error: "There is no phone number on file for this account." };
    }
    if (!invoice.tenant.mpesaConsumerKey || !invoice.tenant.mpesaShortCode) {
      return { error: "M-Pesa is not configured for this operator." };
    }

    // Capture narrowed configuration values in the transaction result. The
    // Prisma relation remains nullable at its declared type after returning
    // from this callback, even though the guard above has already passed.
    const consumerKey = invoice.tenant.mpesaConsumerKey;
    const shortCode = invoice.tenant.mpesaShortCode;

    const intent = await tx.paymentIntent.create({
      data: {
        tenantId: session.tenantId,
        customerId: session.customerId,
        amountMinor: remainingMinor,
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
      select: { id: true, amountMinor: true },
    });

    return { invoice, intent, consumerKey, shortCode };
  });

  if (!context) {
    // The invoice is not this customer's, or does not exist. Either way the
    // answer is the same, and neither reveals anything.
    return seeOther(
      new URL(
        "/portal/pay?error=" +
          encodeURIComponent("That invoice could not be found."),
        req.url,
      ),
    );
  }
  if ("error" in context && typeof context.error === "string") {
    return seeOther(
      new URL(
        "/portal/pay?error=" + encodeURIComponent(context.error),
        req.url,
      ),
    );
  }

  const { invoice, intent, consumerKey, shortCode } = context;
  const tenant = invoice.tenant;

  // The secret and the passkey are decrypted on the way out. They are
  // stored encrypted with APP_ENCRYPTION_KEY, bound to this tenant and
  // column, so a value copied into another operator's row cannot be read.
  const creds: DarajaCredentials = {
    consumerKey,
    consumerSecret: readCredential(
      tenant.id,
      "mpesa_consumer_secret",
      tenant.mpesaConsumerSecret,
    )!,
    shortCode,
    passkey:
      readCredential(tenant.id, "mpesa_passkey", tenant.mpesaPasskey) ??
      undefined,
    env: (tenant.mpesaEnvironment as "sandbox" | "production") ?? "sandbox",
  };

  try {
    const { checkoutRequestId, merchantRequestId } = await stkPush(creds, {
      phone: invoice.customer.phone!,
      amountMinor: intent.amountMinor,
      accountReference: invoice.customer.accountNumber,
      transactionDesc: `Invoice ${invoice.number}`,
      callbackUrl: appUrlFor("/api/payments/stk/callback"),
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

    return seeOther(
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
    return seeOther(
      new URL(
        "/portal/pay?error=" + encodeURIComponent(message),
        req.url,
      ),
    );
  }
}
