import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/lib/db";
import { emitEventInTx } from "@/lib/webhooks";
import {
  tenantProviderFields,
  airtelProvider,
  type ProviderTenant,
} from "@/lib/payments/providers";
import { apiPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Ask an Airtel Money customer to pay.
 *
 * This is Airtel's equivalent of the M-Pesa STK push: the customer gets a
 * USSD prompt on their handset, they enter their PIN, and the money moves.
 *
 * THE RESPONSE IS NOT THE PAYMENT
 * -------------------------------
 * Airtel's answer says the request was accepted and the prompt is on its
 * way. The money moves when the customer answers it, which happens after
 * this response has gone back. So the platform records the attempt as
 * "initiated" and waits for the callback and the enquiry.
 *
 * The provider's transaction id is the key the enquiry is made against, so
 * it is the platform's own id — the one stored on the payment — and not
 * something invented at the last moment.
 *
 * WHO MAY ASK
 * -----------
 * Only staff with the permission to manage subscribers. The amount is not
 * taken from the browser: it is the customer's own outstanding balance,
 * read from the tenant's own data, so a caller cannot invent a price.
 */

const Body = z.object({
  customerId: z.string().uuid(),
  subscriptionId: z.string().uuid().optional(),
  /** Where Airtel posts the result. */
  callbackUrl: z.string().url(),
});

export async function POST(req: Request) {
  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const tenantId = auth.session.tenantId;

  const raw = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(raw);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: `${issue.path.join(".")}: ${issue.message}` },
      { status: 400 },
    );
  }

  const input = parsed.data;

  const context = await withTenant(tenantId, async (tx): Promise<
    | { ok: false; error: string }
    | {
        ok: true;
        customer: { id: string; phone: string | null; accountNumber: string; fullName: string };
        amountMinor: bigint;
        subscriptionId: string | null;
        tenant: ProviderTenant;
      }
  > => {
    const customer = await tx.customer.findFirst({
      where: { id: input.customerId, tenantId },
      select: {
        id: true,
        phone: true,
        accountNumber: true,
        fullName: true,
        isStaff: true,
      },
    });

    if (!customer) {
      return { ok: false, error: "That customer was not found." };
    }

    // Staff are not billed, so there is nothing for them to pay.
    if (customer.isStaff) {
      return { ok: false, error: "That account is staff, so it is not billed." };
    }

    if (!customer.phone) {
      return {
        ok: false,
        error:
          "That customer has no phone number, so Airtel Money cannot reach them.",
      };
    }

    // What they owe. Read from the tenant's own data, never from the
    // browser.
    const open = await tx.invoice.findMany({
      where: {
        tenantId,
        customerId: customer.id,
        status: { in: ["open", "overdue"] },
      },
      orderBy: [{ dueAt: "asc" }],
      select: { totalMinor: true, amountPaidMinor: true },
    });

    let owed = open.reduce(
      (sum, invoice) => sum + (invoice.totalMinor - invoice.amountPaidMinor),
      0n,
    );

    // Nothing billed yet, so the package is what is due.
    if (owed <= 0n) {
      const subscription = input.subscriptionId
        ? await tx.subscription.findFirst({
            where: { id: input.subscriptionId, tenantId, customerId: customer.id },
            select: { id: true, plan: { select: { priceMinor: true } } },
          })
        : await tx.subscription.findFirst({
            where: {
              tenantId,
              customerId: customer.id,
              status: { in: ["active", "grace", "suspended"] },
              accessType: "pppoe",
            },
            orderBy: { createdAt: "desc" },
            select: { id: true, plan: { select: { priceMinor: true } } },
          });

      const plan = subscription?.plan;
      if (subscription) {
        input.subscriptionId = subscription.id;
      }
      owed = plan?.priceMinor ?? 0n;
    }

    if (owed <= 0n) {
      return {
        ok: false,
        error:
          "There is nothing for this customer to pay, so there is nothing to ask Airtel Money to collect.",
      };
    }

    const tenant = await tx.tenant.findFirst({
      where: { id: tenantId },
      select: {
        mpesaEnvironment: true,
        mpesaShortCode: true,
        mpesaConsumerKey: true,
        mpesaConsumerSecret: true,
        mpesaPasskey: true,
        airtelEnvironment: true,
        airtelClientId: true,
        airtelClientSecret: true,
        airtelCallbackSecret: true,
      },
    });

    if (!tenant) {
      return { ok: false, error: "This operator was not found." };
    }

    return {
      ok: true,
      customer: {
        id: customer.id,
        phone: customer.phone,
        accountNumber: customer.accountNumber,
        fullName: customer.fullName,
      },
      amountMinor: owed,
      subscriptionId: input.subscriptionId ?? null,
      tenant: tenantProviderFields(tenantId, tenant),
    };
  });

  if (!context.ok) {
    return NextResponse.json({ error: context.error }, { status: 400 });
  }

  const provider = context.tenant;
  if (!airtelProvider.isConfigured(provider)) {
    return NextResponse.json(
      {
        error:
          "This operator has no Airtel Money credentials. Set the client id and the client secret in the settings.",
      },
      { status: 400 },
    );
  }

  // The transaction id is ours and is what the enquiry is made against.
  const transactionId = `airtel-${crypto.randomUUID()}`;

  let pushed;
  try {
    pushed = await airtelProvider.pushPayment(provider, {
      phone: context.customer.phone as string,
      amountMinor: context.amountMinor,
      // What the customer reads on the prompt: their account number.
      reference: context.customer.accountNumber,
      transactionId,
      callbackUrl: input.callbackUrl,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Airtel Money could not be reached.",
      },
      { status: 502 },
    );
  }

  if (!pushed.accepted) {
    return NextResponse.json(
      { error: pushed.message, provider: "airtel" },
      { status: 400 },
    );
  }

  // The attempt is recorded before anything else, so the callback has
  // something to attach itself to even if it arrives first.
  const intent = await withTenant(tenantId, async (tx) => {
    const created = await tx.paymentIntent.create({
      data: {
        tenantId,
        customerId: context.customer.id,
        subscriptionId: context.subscriptionId,
        amountMinor: context.amountMinor,
        currency: "KES",
        phone: context.customer.phone,
        status: "initiated",
        checkoutRequestId: transactionId,
        metadata: {
          source: "airtel",
          accountReference: context.customer.accountNumber,
        },
      },
    });

    await emitEventInTx(tx, tenantId, "payment.initiated", {
      paymentIntentId: created.id,
      customerId: context.customer.id,
      provider: "airtel",
      amountMinor: created.amountMinor.toString(),
    });

    return created;
  });

  return NextResponse.json(
    {
      ok: true,
      provider: "airtel",
      paymentIntentId: intent.id,
      transactionId,
      amountMinor: context.amountMinor.toString(),
      detail:
        "Airtel Money has been asked to prompt the customer. The money moves when they answer it.",
    },
    { status: 201 },
  );
}
