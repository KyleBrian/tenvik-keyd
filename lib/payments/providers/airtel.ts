/**
 * Airtel Money, Kenya.
 *
 * THE API
 * ------
 * Airtel Africa's Open API. Three endpoints matter here:
 *
 *   POST {base}/auth/oauth2/token              the bearer token
 *   POST {base}/merchant/v2/payments/          ask the customer to pay
 *   GET  {base}/standard/v1/payments/{id}      what actually happened
 *
 * The token is an OAuth2 client-credentials grant with a **JSON** body —
 * Airtel is one of the providers that does not want form-encoded
 * credentials, and getting that wrong is a 401 with no useful message.
 *
 * The payment request carries the country and the currency in the HEADERS
 * as well as in the body. `X-Country: KE` and `X-Currency: KES` are
 * required, not decoration.
 *
 * THE TWO THINGS THAT MATTER
 * ---------------------------
 *
 * 1. **The response to a payment request is not the payment.** The
 *    synchronous response only says the request was accepted. The customer
 *    still has to answer the prompt on their handset, and the money moves
 *    later. So the platform treats a push as "asked", never as "paid".
 *
 * 2. **A callback is not a verdict.** Airtel's callback carries a status
 *    code from a narrow vocabulary — TS and TF — while the enquiry speaks
 *    a wider one (TA, TIP, TE). A TF callback is therefore not proof that
 *    a payment failed for good, and a callback of either kind does not
 *    establish that the money moved.
 *
 *    So: the callback is recorded, and the platform asks Airtel what
 *    actually happened before it credits anybody. That enquiry is the only
 *    thing that settles a payment. See the `verify_airtel_payment` worker
 *    handler.
 *
 * THE PATH AMBIGUITY
 * ------------------
 * Airtel's documented collection endpoint appears as both
 * `/merchant/v1/payments/` and `/merchant/v2/payments/` in the wild. The
 * client tries v2 first and falls back to v1 on a 404, so an operator whose
 * Airtel application is on either path works without being told which.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  wholeShillings,
  type ConfirmResult,
  type PaymentProvider,
  type ProviderTenant,
  type PushPaymentRequest,
  type PushPaymentResult,
  type TransactionStatus,
} from "./types";

export type AirtelEnvironment = "sandbox" | "production";

/**
 * The two environments.
 *
 * `airtel.africa` and `airtelkenya.com` are both in circulation in
 * Airtel's own documentation and in the integrations written against it.
 * They serve the same API, so the base is tried in order and the first
 * one that answers wins.
 */
const BASES: Record<AirtelEnvironment, string[]> = {
  sandbox: [
    "https://openapiuat.airtel.africa",
    "https://openapiuat.airtelkenya.com",
  ],
  production: [
    "https://openapi.airtel.africa",
    "https://openapi.airtelkenya.com",
  ],
};

const TOKEN_PATH = "/auth/oauth2/token";
const PAYMENT_PATHS = ["/merchant/v2/payments/", "/merchant/v1/payments/"];
const ENQUIRY_PATH = "/standard/v1/payments/";

/** Airtel refuses a request that takes too long; so does the platform. */
const TIMEOUT_MS = 30_000;

export interface AirtelCallback {
  transaction: {
    id: string;
    message?: string;
    status_code?: string;
    airtel_money_id?: string;
  };
  /**
   * The signature, when the operator has callback authentication on.
   *
   * Empty means the operator has not enabled it — and that is a decision
   * the operator made, not a failure. It does mean the callback is
   * unauthenticated, which the platform says out loud.
   */
  hash?: string;
}

/**
 * Airtel's status vocabulary.
 *
 * The callback speaks a narrow one and the enquiry a wide one, and this
 * maps both onto the platform's four states.
 */
export function airtelStatus(code: string | null | undefined): TransactionStatus {
  switch ((code ?? "").toUpperCase()) {
    case "TS":
      return "success";
    case "TF":
      return "failed";
    case "TIP":
    case "TA":
      return "pending";
    case "TE":
      return "failed";
    default:
      return "unknown";
  }
}

/**
 * The bearer token.
 *
 * Cached for a little under half its life, because Airtel's tokens expire
 * in 180 seconds and a payment push that fetches a fresh token every time
 * is two round trips where one would do.
 */
let cachedToken: { token: string; expiresAt: number; base: string } | null = null;

export function clearAirtelTokenCache(): void {
  cachedToken = null;
}

async function fetchToken(
  base: string,
  creds: { clientId: string; clientSecret: string },
): Promise<{ token: string; expiresIn: number }> {
  const response = await fetch(`${base}${TOKEN_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      grant_type: "client_credentials",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!response.ok || !body.access_token) {
    throw new Error(
      `Airtel refused the credentials: ${
        body.error_description ?? body.error ?? `HTTP ${response.status}`
      }`,
    );
  }

  return { token: body.access_token, expiresIn: body.expires_in ?? 180 };
}

async function tokenFor(
  tenant: ProviderTenant,
): Promise<{ token: string; base: string }> {
  const env = (tenant.airtelEnvironment === "production"
    ? "production"
    : "sandbox") as AirtelEnvironment;
  const clientId = tenant.airtelClientId;
  const clientSecret = tenant.airtelClientSecret;

  if (!clientId || !clientSecret) {
    throw new Error(
      "This operator has no Airtel Money credentials. Set the client id and the client secret in the settings.",
    );
  }

  const bases = BASES[env];
  const cached =
    cachedToken && cachedToken.expiresAt > Date.now() && bases.includes(cachedToken.base)
      ? cachedToken
      : null;

  if (cached) {
    return { token: cached.token, base: cached.base };
  }

  let lastError: unknown = null;
  for (const base of bases) {
    try {
      const { token, expiresIn } = await fetchToken(base, { clientId, clientSecret });
      cachedToken = {
        token,
        base,
        // Use half the life, so a token cannot expire between the fetch and
        // the request that uses it.
        expiresAt: Date.now() + Math.max(30, Math.floor(expiresIn / 2)) * 1000,
      };
      return { token, base };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Airtel Money could not be reached");
}

/**
 * The MSISDN in the national form Airtel expects.
 *
 * Airtel takes `712345678`. The platform stores `254712345678`. The
 * conversion is the same one every other provider does, and it is done
 * here so no caller has to know.
 */
export function toNationalMsisdn(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("254")) return digits.slice(3);
  if (digits.startsWith("0")) return digits.slice(1);
  return digits;
}

async function postPayment(
  tenant: ProviderTenant,
  request: PushPaymentRequest,
): Promise<PushPaymentResult> {
  const { token, base } = await tokenFor(tenant);

  const amount = wholeShillings(request.amountMinor);
  if (amount <= 0) {
    return {
      transactionId: request.transactionId,
      accepted: false,
      message: "Airtel Money collects whole shillings, and that amount is not one.",
    };
  }

  const body = {
    // What the customer reads on the prompt.
    reference: request.reference,
    subscriber: {
      country: "KE",
      currency: "KES",
      msisdn: toNationalMsisdn(request.phone),
    },
    transaction: {
      amount,
      country: "KE",
      currency: "KES",
      // Our own id, and the key an enquiry is made against.
      id: request.transactionId,
    },
  };

  const headers = {
    Authorization: `Bearer ${token}`,
    "X-Country": "KE",
    "X-Currency": "KES",
    "Content-Type": "application/json",
  };

  let lastError: string | null = null;

  for (const path of PAYMENT_PATHS) {
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(
        `Airtel Money could not be reached: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    // A 404 means this Airtel application is on the other version of the
    // path, not that the request was wrong. Try the other one.
    if (response.status === 404 || response.status === 405) {
      lastError = `Airtel Money answered 404 for ${path}`;
      continue;
    }

    const payload = (await response.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      data?: {
        transaction?: { id?: string; status?: string; message?: string };
      };
    };

    if (!response.ok) {
      throw new Error(
        `Airtel Money refused the payment request: ${
          payload.message ?? `HTTP ${response.status}`
        }`,
      );
    }

    const transaction = payload.data?.transaction;

    return {
      transactionId: transaction?.id ?? request.transactionId,
      // Airtel's own words for a request it refused. The status field is
      // "Failed" when it will not take the money.
      accepted: (transaction?.status ?? "").toLowerCase() !== "failed",
      message:
        transaction?.message ??
        payload.message ??
        "The request was sent to the customer's handset.",
    };
  }

  throw new Error(
    lastError ?? "Airtel Money does not serve the collection endpoint on this path.",
  );
}

/**
 * Ask Airtel what actually happened.
 *
 * This is the method the platform trusts. Everything else — a push
 * response, a callback — is a hint.
 */
async function confirmTransaction(
  tenant: ProviderTenant,
  transactionId: string,
): Promise<ConfirmResult> {
  const { token, base } = await tokenFor(tenant);

  const response = await fetch(`${base}${ENQUIRY_PATH}${encodeURIComponent(transactionId)}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Country": "KE",
      "X-Currency": "KES",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    transaction?: {
      id?: string;
      status?: string;
      message?: string;
      airtel_money_id?: string;
    };
    message?: string;
  };

  if (!response.ok) {
    throw new Error(
      `Airtel Money could not be asked about the transaction: ${
        payload.message ?? `HTTP ${response.status}`
      }`,
    );
  }

  const transaction = payload.transaction;
  if (!transaction) {
    return {
      status: "unknown",
      message: payload.message ?? "Airtel Money did not describe the transaction.",
      receipt: null,
    };
  }

  return {
    status: airtelStatus(transaction.status),
    message: transaction.message ?? payload.message ?? "",
    // The receipt is Airtel's own id for the money that moved. It only
    // exists on a transaction that succeeded.
    receipt: transaction.airtel_money_id ?? null,
  };
}

/**
 * Is this callback one of ours?
 *
 * Airtel can sign its callbacks with an HMAC-SHA256 over the request body.
 * When the operator has set a callback secret, a callback without a
 * matching signature is refused: a callback is a request to credit money,
 * and an unsigned one is a stranger's word for it.
 *
 * When no secret is set, the callback cannot be authenticated and this
 * says so — the caller is expected to treat it as weaker, not to treat it
 * as verified.
 */
export function verifyAirtelCallback(
  rawBody: string,
  callback: AirtelCallback,
  secret: string | null,
): { ok: boolean; reason: string } {
  if (!secret) {
    return {
      ok: true,
      reason:
        "This operator has no callback secret, so the callback is unauthenticated. It was still confirmed with Airtel before any money was credited.",
    };
  }

  const provided = callback.hash ?? "";
  if (!provided) {
    return {
      ok: false,
      reason: "The callback carried no signature, and this operator requires one.",
    };
  }

  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");

  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return {
      ok: false,
      reason: "The callback's signature did not match.",
    };
  }

  return { ok: true, reason: "The callback's signature matched." };
}

/**
 * Airtel Money, as a payment provider.
 */
export const airtelProvider: PaymentProvider = {
  name: "airtel",
  isConfigured(tenant) {
    return Boolean(tenant.airtelClientId && tenant.airtelClientSecret);
  },
  pushPayment: postPayment,
  confirmTransaction,
};
