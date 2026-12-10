/**
 * Safaricom M-Pesa Daraja client.
 *
 * Daraja has three moving parts and each has its own failure mode:
 *
 *   OAuth      the token expires after an hour. It is fetched per request
 *              rather than cached, because a cached-but-expired token is the
 *              hardest kind of failure to diagnose.
 *
 *   STK push  the amount is in WHOLE SHILLINGS, not cents. The platform
 *              stores minor units, so the conversion happens here, in one
 *              place, where it can be seen and tested.
 *
 *   C2B       the validation callback is called synchronously and Safaricom
 *              waits about eight seconds. It must answer fast and must not
 *              do heavy work.
 */

export type DarajaEnvironment = "sandbox" | "production";

export interface DarajaCredentials {
  consumerKey: string;
  consumerSecret: string;
  shortCode: string;
  /** The passkey issued with the short code. Required for STK push. */
  passkey?: string;
  env: DarajaEnvironment;
}

export interface StkPushRequest {
  phone: string;
  amountMinor: bigint;
  accountReference: string;
  transactionDesc: string;
  callbackUrl: string;
}

export interface StkPushResult {
  checkoutRequestId: string;
  merchantRequestId: string;
}

/** Whether Daraja definitely rejected a push or its outcome is ambiguous. */
export type StkPushOutcome = "rejected" | "unknown";

export class DarajaStkPushError extends Error {
  readonly outcome: StkPushOutcome;

  constructor(message: string, outcome: StkPushOutcome) {
    super(message);
    this.name = "DarajaStkPushError";
    this.outcome = outcome;
  }
}

export interface StkCallbackBody {
  stkCallback: {
    CheckoutRequestID: string;
    ResultCode: number;
    ResultDesc: string;
    CallbackMetadata?: {
      Item?: Array<{ Name: string; Value: string | number }>;
    };
  };
}

const BASE_URLS: Record<DarajaEnvironment, string> = {
  sandbox: "https://sandbox.safaricom.co.ke",
  production: "https://api.safaricom.co.ke",
};

function baseUrl(env: DarajaEnvironment): string {
  return BASE_URLS[env] ?? BASE_URLS.sandbox;
}

/**
 * Daraja wants YYYYMMDDHHMMSS in Nairobi time.
 *
 * It is not "local time" to the server: the platform runs in UTC, which is
 * three hours behind Kenya, and a password built from a UTC stamp is
 * rejected by Safaricom. Kenya has no daylight saving, so a fixed offset is
 * exact all year.
 */
const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

export function darajaTimestamp(now: Date = new Date()): string {
  const nairobi = new Date(now.getTime() + NAIROBI_OFFSET_MS);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return (
    `${nairobi.getUTCFullYear()}` +
    `${pad(nairobi.getUTCMonth() + 1)}` +
    `${pad(nairobi.getUTCDate())}` +
    `${pad(nairobi.getUTCHours())}` +
    `${pad(nairobi.getUTCMinutes())}` +
    `${pad(nairobi.getUTCSeconds())}`
  );
}

/**
 * Normalise a Kenyan phone number to 254XXXXXXXXX.
 *
 * Accepts +2547…, 2547…, 07… and 7…. Anything else is passed through
 * untouched so the provider's own error message is what the operator sees.
 */
export function normalizePhone(phone: string): string {
  const digits = phone.replace(/[^\d]/g, "");

  if (digits.startsWith("254") && digits.length === 12) return digits;
  if (digits.startsWith("0") && digits.length === 10) {
    return `254${digits.slice(1)}`;
  }
  if (digits.length === 9) return `254${digits}`;
  return digits;
}

/**
 * Convert minor units to whole shillings for the Daraja API.
 *
 * Rounds to the nearest shilling rather than truncating, so a 99.5 cent
 * invoice is not silently invoiced as 99 cents.
 */
export function toShillings(amountMinor: bigint): number {
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  const shillings = (abs + 50n) / 100n;
  return Number(negative ? -shillings : shillings);
}

/** Fetch an OAuth token. Never cached: an expired token is worse than a
 *  round trip. */
export async function getOAuthToken(
  creds: DarajaCredentials,
): Promise<string> {
  const basic = Buffer.from(
    `${creds.consumerKey}:${creds.consumerSecret}`,
  ).toString("base64");

  const url = `${baseUrl(creds.env)}/oauth/v1/generate?grant_type=client_credentials`;

  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Basic ${basic}` },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(
      `Daraja OAuth failed with ${res.status}: ${await res.text()}`,
    );
  }

  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) {
    throw new Error("Daraja OAuth response contained no access token");
  }
  return body.access_token;
}

/** The encrypted passkey Daraja expects in the request body. */
export function buildPassword(creds: DarajaCredentials, now: Date = new Date()): string {
  const passkey = creds.passkey ?? "";
  return Buffer.from(
    `${creds.shortCode}${passkey}${darajaTimestamp(now)}`,
  ).toString("base64");
}

/**
 * Send an STK push.
 *
 * The checkout request id is returned so it can be persisted against the
 * payment intent. A callback that arrives before that write lands would
 * otherwise be unmatchable, and the payment would be lost.
 */
export async function stkPush(
  creds: DarajaCredentials,
  request: StkPushRequest,
): Promise<StkPushResult> {
  if (!creds.passkey) {
    throw new Error("M-Pesa passkey is not configured for this operator");
  }

  // OAuth is completed before an STK request is sent, so its failure is
  // definitive: no customer prompt could have been created.
  let token: string;
  try {
    token = await getOAuthToken(creds);
  } catch (error) {
    throw new DarajaStkPushError(
      error instanceof Error ? error.message : "Daraja authentication failed",
      "rejected",
    );
  }
  const now = new Date();

  const body = {
    BusinessShortCode: creds.shortCode,
    Password: buildPassword(creds, now),
    Timestamp: darajaTimestamp(now),
    TransactionType: "CustomerPayBill",
    Amount: toShillings(request.amountMinor),
    PartyA: normalizePhone(request.phone),
    PartyB: creds.shortCode,
    PhoneNumber: normalizePhone(request.phone),
    CallBackURL: request.callbackUrl,
    AccountReference: request.accountReference,
    TransactionDesc: request.transactionDesc,
  };

  let res: Response;
  try {
    res = await fetch(`${baseUrl(creds.env)}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    // The request may have reached Daraja before the connection failed.
    // Do not tell the caller it failed or encourage another prompt.
    throw new DarajaStkPushError(
      error instanceof Error ? error.message : "Daraja request outcome is unknown",
      "unknown",
    );
  }

  let text: string;
  try {
    text = await res.text();
  } catch (error) {
    throw new DarajaStkPushError(
      error instanceof Error ? error.message : "Daraja response could not be read",
      "unknown",
    );
  }

  if (!res.ok) {
    const outcome = res.status >= 500 ? "unknown" : "rejected";
    throw new DarajaStkPushError(
      `Daraja STK push failed with ${res.status}: ${text}`,
      outcome,
    );
  }

  let parsed: {
    CheckoutRequestID?: string;
    MerchantRequestID?: string;
    ResponseCode?: number | string;
    ResponseDescription?: string;
  };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new DarajaStkPushError(
      "Daraja returned an unreadable STK response; the payment outcome is unknown",
      "unknown",
    );
  }

  if (parsed.ResponseCode === undefined || parsed.ResponseCode === null) {
    throw new DarajaStkPushError(
      "Daraja returned no STK result code; the payment outcome is unknown",
      "unknown",
    );
  }

  const responseCode = Number(parsed.ResponseCode);
  if (!Number.isFinite(responseCode)) {
    throw new DarajaStkPushError(
      "Daraja returned an invalid STK result code; the payment outcome is unknown",
      "unknown",
    );
  }

  if (responseCode !== 0) {
    throw new DarajaStkPushError(
      `Daraja rejected the STK push: ${parsed.ResponseDescription ?? text}`,
      "rejected",
    );
  }

  if (!parsed.CheckoutRequestID) {
    throw new DarajaStkPushError(
      "Daraja accepted the STK push but returned no checkout identifier",
      "unknown",
    );
  }

  return {
    checkoutRequestId: parsed.CheckoutRequestID,
    merchantRequestId: parsed.MerchantRequestID ?? "",
  };
}

/**
 * The C2B validation response.
 *
 * Daraja reads ResultCode 0 as "accept the customer into the bill payment
 * queue" and anything else as a rejection. The description is shown to the
 * customer on their handset, so it is written for them, not for the logs.
 *
 * THE AMOUNT
 * ----------
 * `TransAmount` is the amount Daraja collects. Sending it means the customer
 * is charged exactly what their package costs — the price on the bill, or
 * the plan price if nothing is billed yet — instead of whatever they chose
 * to type on the handset.
 *
 * That matters for more than tidiness. A paybill that accepts any amount
 * is a paybill where "I paid 5,000 for a 3,000 package" happens by
 * accident, every time a customer is unsure. Sending the amount makes the
 * package the price, and the operator's bill and the customer's payment
 * agree without anybody having to reconcile them by hand.
 *
 * `AccountReference` echoes the reference back, which is what a customer
 * sees on their M-Pesa confirmation slip.
 *
 * A rejected account carries neither, because there is nothing to say
 * about an account the platform cannot resolve.
 */
export function validationResponse(
  accepted: boolean,
  details?: { amountMinor?: bigint | null; accountReference?: string | null },
): {
  ResultCode: number;
  ResultDesc: string;
  TransAmount?: string;
  AccountReference?: string;
} {
  if (!accepted) {
    return {
      ResultCode: 1,
      ResultDesc: "Reject service request due to invalid account number",
    };
  }

  const response: {
    ResultCode: number;
    ResultDesc: string;
    TransAmount?: string;
    AccountReference?: string;
  } = {
    ResultCode: 0,
    ResultDesc: "Accept service request successfully",
  };

  if (details?.amountMinor !== undefined && details.amountMinor !== null) {
    // Whole shillings, as a string. Daraja collects in shillings.
    response.TransAmount = String(details.amountMinor / 100n);
  }

  if (details?.accountReference) {
    response.AccountReference = details.accountReference;
  }

  return response;
}

/**
 * Query the status of an STK push.
 *
 * Used by the operator UI to reconcile a payment whose callback never
 * arrived — the callback can be lost, and the money can still be there.
 */
export async function queryStk(
  creds: DarajaCredentials,
  checkoutRequestId: string,
): Promise<unknown> {
  const token = await getOAuthToken(creds);
  const now = new Date();

  const res = await fetch(`${baseUrl(creds.env)}/mpesa/stkpush/v1/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      BusinessShortCode: creds.shortCode,
      Password: buildPassword(creds, now),
      Timestamp: darajaTimestamp(now),
      CheckoutRequestID: checkoutRequestId,
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Daraja STK query failed with ${res.status}: ${text}`);
  }
  return JSON.parse(text);
}
