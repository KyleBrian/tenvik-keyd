import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getPrisma, withTenant } from "@/lib/db";
import {
  tenantProviderFields,
  verifyAirtelCallback,
  type AirtelCallback,
} from "@/lib/payments/providers";

export const dynamic = "force-dynamic";

/**
 * The Airtel Money callback.
 *
 * WHAT A CALLBACK IS
 * ------------------
 * Airtel posts here when a transaction reaches a state it thinks is worth
 * reporting. It is a **notification, not a verdict**:
 *
 *   - the status code in a callback is drawn from a narrow vocabulary
 *     (TS and TF), while the enquiry speaks a wider one (TA, TIP, TE);
 *   - a TF callback is therefore not proof that a payment failed for good;
 *   - and a callback of either kind does not establish that the money
 *     moved.
 *
 * So the callback does exactly two things:
 *
 *   1. **It is recorded.** The event is written against the payment, keyed
 *      on the provider's own transaction id, so a repeated callback is a
 *      no-op rather than a second credit.
 *
 *   2. **It is verified.** The platform asks Airtel what actually happened
 *      — the collection enquiry — and only a confirmed success moves money.
 *      That enquiry runs as a queued job, so it is retried rather than
 *      lost, and it is the ONLY thing that credits an Airtel payment.
 *
 * WHY NOT SETTLE HERE
 * -------------------
 * Settling inline would mean crediting a customer on the strength of a
 * notification that a third party can forge, and that Airtel's own
 * documentation says is not final. The cost of the enquiry is one HTTP
 * round trip; the cost of a wrong credit is a customer's money.
 *
 * THE SIGNATURE
 * -------------
 * When the operator has set a callback secret, a callback without a
 * matching HMAC-SHA256 over the body is refused. When they have not, the
 * callback is accepted but recorded as unauthenticated — and it still
 * cannot move money on its own, because the enquiry comes later.
 */

export async function POST(req: Request) {
  // The raw body, because the signature is over the bytes and not over a
  // re-serialised object.
  const rawBody = await req.text();

  let callback: AirtelCallback;
  try {
    callback = JSON.parse(rawBody) as AirtelCallback;
  } catch {
    return NextResponse.json({ error: "malformed body" }, { status: 400 });
  }

  const transactionId = callback?.transaction?.id?.trim();
  if (!transactionId) {
    return NextResponse.json({ error: "malformed callback" }, { status: 400 });
  }

  // Which operator is this? The transaction id is the platform's own, and
  // it carries the tenant in the payment it belongs to.
  const intent = await getPrisma().paymentIntent.findFirst({
    where: { checkoutRequestId: transactionId },
    select: {
      id: true,
      tenantId: true,
      customerId: true,
      subscriptionId: true,
      status: true,
      tenant: {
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
      },
    },
  });

  if (!intent) {
    // A payment this platform never made. Reconciliation catches it later.
    return NextResponse.json({ status: "unknown", detail: "no matching payment" });
  }

  const provider = tenantProviderFields(intent.tenantId, intent.tenant);

  // The signature, when there is one to check.
  const verified = verifyAirtelCallback(
    rawBody,
    callback,
    provider.airtelCallbackSecret,
  );

  if (!verified.ok) {
    return NextResponse.json({ error: verified.reason }, { status: 401 });
  }

  const statusCode = callback.transaction.status_code ?? "";
  const airtelMoneyId = callback.transaction.airtel_money_id ?? null;

  const recorded = await withTenant(intent.tenantId, async (tx) => {
    // The event, keyed on the provider's own id. A repeated callback is a
    // no-op, so a retry cannot credit the customer twice.
    const existing = await tx.paymentEvent.findFirst({
      where: { provider: "airtel", externalId: `airtel:${transactionId}` },
      select: { id: true },
    });

    if (existing) {
      return { duplicate: true };
    }

    await tx.paymentEvent.create({
      data: {
        tenantId: intent.tenantId,
        paymentIntentId: intent.id,
        provider: "airtel",
        eventType: `airtel_callback_${statusCode.toLowerCase() || "unknown"}`,
        externalId: `airtel:${transactionId}`,
        payload: {
          raw: JSON.parse(rawBody) as Prisma.InputJsonValue,
          signatureChecked: verified.ok,
          signatureNote: verified.reason,
        },
        receivedAt: new Date(),
      },
    });

    // Ask Airtel what actually happened. This is what settles the payment.
    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        tenantId: intent.tenantId,
        kind: "verify_airtel_payment",
        payload: {
          intentId: intent.id,
          transactionId,
          callbackStatusCode: statusCode,
          airtelMoneyId,
        },
        idempotencyKey: `airtel-verify:${intent.id}`,
      },
    });

    return { duplicate: false };
  });

  if (recorded.duplicate) {
    return NextResponse.json({ status: "duplicate", detail: "callback already processed" });
  }

  // Airtel does not read a body it does not expect, but a 200 that says
  // what happened is friendlier than a bare one.
  return NextResponse.json({
    status: "accepted",
    detail:
      "The callback was recorded. The payment is confirmed with Airtel before anything is credited.",
    signature: verified.reason,
  });
}
