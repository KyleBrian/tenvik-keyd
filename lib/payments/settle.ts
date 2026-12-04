/**
 * Payment settlement.
 *
 * The hard part of an M-Pesa integration is not the request, it is the
 * callback. Safaricom retries, the network splits, and a callback can arrive
 * twice, late, or for a payment that was never initiated by this platform.
 *
 * Three rules keep that from becoming a double credit:
 *
 *   1. The provider's event id is recorded under a unique key, so a replay
 *      is a no-op rather than a second settlement.
 *   2. The intent is transitioned with a conditional update — "only if it is
 *      still pending" — so two concurrent callbacks cannot both win.
 *   3. The ledger posting and the service release happen only after that
 *      transition succeeds, and they go through the job queue, so they are
 *      retried rather than lost.
 *
 * The dependencies are injected rather than imported so the policy can be
 * tested without a database, a payment provider, or a network.
 */

import type { Prisma } from "@prisma/client";
import { toShillings, type StkCallbackBody } from "./daraja";
import { samePhone } from "@/lib/phone";

export interface SettleIntent {
  id: string;
  tenantId: string;
  customerId: string;
  amountMinor: bigint;
  status: string;
  phone?: string | null;
  checkoutRequestId?: string | null;
  metadata?: unknown;
}

export interface PaymentEventInput {
  tenantId: string;
  paymentIntentId: string | null;
  provider: string;
  eventType: string;
  externalId: string;
  payload: Prisma.InputJsonValue;
  receivedAt: Date;
}

export interface TransitionExtra {
  mpesaReceiptNumber?: string;
  settledAt?: Date;
}

export interface SettleDeps {
  /** Returns false when the event was already recorded. */
  recordEvent(event: PaymentEventInput): Promise<boolean>;
  /** Conditional transition. Returns true only if it actually moved. */
  transitionIntent(
    id: string,
    from: string[],
    to: string,
    extra?: TransitionExtra,
  ): Promise<boolean>;
  postLedgerEntry(intent: SettleIntent): Promise<void>;
  /**
   * Apply the money to the customer's account: settle the bills it covers
   * and hold the remainder as credit.
   *
   * Separate from the ledger posting because the two have different failure
   * modes. If the ledger posting fails, the money is not in the books and
   * the bills are still open — consistent. If this fails, the money IS in
   * the books and the bills are still open — recoverable by retrying this
   * one job, with nothing double-counted.
   */
  applyPayment(intent: SettleIntent): Promise<void>;
  enqueue(
    kind: string,
    payload: Record<string, unknown>,
    idempotencyKey: string,
  ): Promise<void>;
  releaseService(intent: SettleIntent): Promise<void>;
}

export interface CallbackOutcome {
  status: "settled" | "failed" | "duplicate" | "unknown";
  reason: string;
}

function metadataValue(
  body: StkCallbackBody,
  name: string,
): string | null {
  const items = body.stkCallback?.CallbackMetadata?.Item ?? [];
  const found = items.find((i) => i.Name === name);
  if (found === undefined) return null;
  return found.Value === null || found.Value === undefined
    ? null
    : String(found.Value);
}

function readSubscriptionId(intent: SettleIntent): string | null {
  const meta = intent.metadata;
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    const value = (meta as Record<string, unknown>).subscriptionId;
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

/**
 * Handle an STK callback.
 *
 * Never throws for a business outcome — a failed payment is a result, not
 * an error. Throwing would make the caller retry a callback that has
 * already been dealt with.
 */
export async function handleStkCallback(
  deps: SettleDeps,
  body: StkCallbackBody,
  loadIntent: () => Promise<SettleIntent | null>,
): Promise<CallbackOutcome> {
  const callback = body?.stkCallback;
  const checkoutRequestId = callback?.CheckoutRequestID;

  if (!callback || !checkoutRequestId) {
    return { status: "unknown", reason: "malformed callback" };
  }

  const resultCode = Number(callback.ResultCode);
  const receipt = metadataValue(body, "MpesaReceiptNumber");
  const amount = metadataValue(body, "Amount");

  // The event id has to be stable across retries of the SAME callback but
  // different for a genuinely different event. The receipt number is the
  // strongest identifier available on a successful payment.
  const externalId =
    receipt && receipt.length > 0
      ? `stk:${receipt}`
      : `stk:${checkoutRequestId}:${resultCode}`;

  const intent = await loadIntent();

  const recorded = await deps.recordEvent({
    tenantId: intent?.tenantId ?? "00000000-0000-0000-0000-000000000000",
    paymentIntentId: intent?.id ?? null,
    provider: "mpesa",
    eventType: resultCode === 0 ? "stk_success" : "stk_failure",
    externalId,
    payload: body as unknown as Prisma.InputJsonValue,
    receivedAt: new Date(),
  });

  if (!recorded) {
    // A replay. The first delivery already did the work.
    return { status: "duplicate", reason: "callback already processed" };
  }

  if (!intent) {
    // The money may have arrived for a payment this platform never made —
    // the customer used the short code directly. Reconciliation handles it.
    return {
      status: "unknown",
      reason: "no payment intent for this checkout request",
    };
  }

  if (resultCode === 0) {
    const callbackPhone = metadataValue(body, "PhoneNumber");
    const callbackAmount = amount === null ? Number.NaN : Number(amount);
    const amountMatches =
      Number.isSafeInteger(callbackAmount) &&
      callbackAmount > 0 &&
      toShillings(intent.amountMinor) === callbackAmount;
    const phoneMatches =
      Boolean(intent.phone && callbackPhone && samePhone(intent.phone, callbackPhone));

    if (!amountMatches || !phoneMatches) {
      // A success callback that does not agree with the original intent is
      // not safe to settle automatically. Keep it visible for reconciliation
      // instead of trusting callback metadata to change the ledger amount.
      await deps.transitionIntent(
        intent.id,
        ["initiated", "pending", "unknown"],
        "unknown",
      );
      return {
        status: "unknown",
        reason: !amountMatches
          ? "successful callback amount does not match the payment intent"
          : "successful callback phone does not match the payment intent",
      };
    }
  }

  if (resultCode !== 0) {
    const moved = await deps.transitionIntent(
      intent.id,
      ["initiated", "pending", "unknown"],
      "failed",
    );

    if (!moved) {
      return { status: "duplicate", reason: "intent was not pending" };
    }

    // A failed payment must not leave the service running. The subscription
    // is suspended rather than deleted, so it can be restored once the
    // customer pays.
    const subscriptionId = readSubscriptionId(intent);
    if (subscriptionId) {
      await deps.enqueue(
        "suspend_subscription",
        {
          subscriptionId,
          reason: callback.ResultDesc || "payment failed",
        },
        `suspend:${intent.id}`,
      );
    }

    return {
      status: "failed",
      reason: callback.ResultDesc || "payment failed",
    };
  }

  // Success. The conditional transition is the concurrency guard: if a
  // duplicate callback got here first, this returns false and nothing is
  // posted twice.
  const moved = await deps.transitionIntent(
    intent.id,
    ["initiated", "pending", "unknown"],
    "success",
    {
      ...(receipt ? { mpesaReceiptNumber: receipt } : {}),
      settledAt: new Date(),
    },
  );

  if (!moved) {
    return { status: "duplicate", reason: "intent was already settled" };
  }

  // Post to the ledger and release the service through the queue, so a
  // failure here is retried instead of silently dropping the money.
  await deps.postLedgerEntry({
    ...intent,
    amountMinor: amount ? BigInt(amount) * 100n : intent.amountMinor,
  });

  // Split the money across the bills it settles, and hold the rest as
  // credit. Without this the payment is in the bank and the account has no
  // idea what it paid for.
  await deps.applyPayment({
    ...intent,
    amountMinor: amount ? BigInt(amount) * 100n : intent.amountMinor,
  });

  await deps.releaseService(intent);

  return { status: "settled", reason: callback.ResultDesc || "success" };
}
