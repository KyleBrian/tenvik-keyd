/**
 * M-Pesa, through Safaricom's Daraja.
 *
 * THE ADAPTER'S JOB
 * -----------------
 * The Daraja code in `lib/payments/daraja.ts` is good and it is not going
 * anywhere. What it did not have was a shape that another provider could
 * also be, because it knew things a provider does not have to know — the
 * short code, the passkey, the paybill validation contract.
 *
 * So this file is the adapter: it takes the platform's idea of "ask this
 * customer to pay" and "what actually happened" and expresses them in
 * Daraja's terms.
 *
 * TWO THINGS WORTH KNOWING
 * -------------------------
 *
 * 1. **A push is not a payment.** Daraja's response says the request was
 *    accepted and the customer has been prompted. The money moves when the
 *    customer answers. The platform treats the push as "asked".
 *
 * 2. **M-Pesa's callback IS a verdict.** Unlike Airtel's, Daraja's
 *    callback carries a result code that is final for the transaction — a
 *    successful STK callback is a settled payment. The platform still
 *    records the event and still settles through the queue, but it does
 *    not have to go and ask Safaricom what happened, because Safaricom
 *    already said.
 */

import {
  queryStk,
  stkPush,
  type DarajaEnvironment,
} from "../daraja";
import {
  wholeShillings,
  type ConfirmResult,
  type PaymentProvider,
  type ProviderTenant,
  type PushPaymentRequest,
  type PushPaymentResult,
  type TransactionStatus,
} from "./types";

/**
 * Daraja's result codes, as the platform's four states.
 *
 * A "0" is a success. Anything else is a failure — except that a query
 * for a transaction Safaricom has never heard of is not a failure of the
 * transaction, it is a failure of the query.
 */
export function mpesaStatus(code: number | string | null | undefined): TransactionStatus {
  const value = typeof code === "string" ? Number(code) : code;
  if (value === 0) return "success";
  if (value === null || value === undefined || Number.isNaN(value)) return "unknown";
  return "failed";
}

function credentialsFor(tenant: ProviderTenant) {
  const consumerKey = tenant.mpesaConsumerKey;
  const consumerSecret = tenant.mpesaConsumerSecret;
  const shortCode = tenant.mpesaShortCode;

  if (!consumerKey || !consumerSecret || !shortCode) {
    throw new Error(
      "This operator has no M-Pesa credentials. Set the consumer key, the consumer secret and the short code in the settings.",
    );
  }

  return {
    consumerKey,
    consumerSecret,
    shortCode,
    passkey: tenant.mpesaPasskey ?? undefined,
    env: (tenant.mpesaEnvironment === "production"
      ? "production"
      : "sandbox") as DarajaEnvironment,
  };
}

async function push(
  tenant: ProviderTenant,
  request: PushPaymentRequest,
): Promise<PushPaymentResult> {
  const creds = credentialsFor(tenant);

  const result = await stkPush(creds, {
    phone: request.phone,
    amountMinor: request.amountMinor,
    accountReference: request.reference,
    transactionDesc: `Payment for ${request.reference}`,
    callbackUrl: request.callbackUrl,
  });

  return {
    transactionId: result.checkoutRequestId,
    accepted: true,
    message: "The customer has been prompted on their handset.",
  };
}

async function confirm(
  tenant: ProviderTenant,
  transactionId: string,
): Promise<ConfirmResult> {
  const creds = credentialsFor(tenant);
  const result = (await queryStk(creds, transactionId)) as {
    ResultCode?: number;
    ResultDesc?: string;
    CheckoutRequestID?: string;
  };

  return {
    status: mpesaStatus(result.ResultCode),
    message: result.ResultDesc ?? "",
    // Safaricom's receipt is not in the query response, so there is none.
    receipt: null,
  };
}

/**
 * M-Pesa, as a payment provider.
 */
export const mpesaProvider: PaymentProvider = {
  name: "mpesa",
  isConfigured(tenant) {
    return Boolean(
      tenant.mpesaConsumerKey &&
        tenant.mpesaConsumerSecret &&
        tenant.mpesaShortCode,
    );
  },
  pushPayment: push,
  confirmTransaction: confirm,
};

/**
 * Daraja collects in shillings, and an STK push is capped well below this.
 * The cap is Daraja's, not the platform's, and it is here so a caller
 * learns about it before Airtel rejects the request.
 */
export function mpesaWholeShillings(amountMinor: bigint): number {
  return wholeShillings(amountMinor);
}
