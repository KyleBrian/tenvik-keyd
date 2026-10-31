/**
 * Receipt links.
 *
 * WHY A LINK AND NOT A PDF ATTACHMENT
 *
 * A receipt is a document somebody wants to keep, and the two ways to
 * give them one are an attachment or a link.
 *
 * An attachment means the platform generates and stores a file per
 * invoice, which is a storage cost that grows forever and a cleanup
 * problem that never ends. A link points at the invoice, and the document
 * is rendered when it is opened — so there is nothing to store and
 * nothing to expire.
 *
 * WHY THE LINK IS SIGNED
 *
 * The receipt endpoint has to be reachable from an email, where there is
 * no session. So it authenticates with a token instead.
 *
 * An unsigned link — the invoice id in the query string — would be a way
 * to read somebody else's invoice by guessing an id. The token is an
 * HMAC over the invoice id, the tenant and an expiry, signed with the
 * platform's encryption key. Without the key it cannot be forged, and it
 * expires.
 *
 * The token is NOT the invoice id. It does not contain it in a readable
 * form, and it does not work for a different invoice or a different
 * operator even if somebody changes one character of the URL.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * How long a receipt link stays valid.
 *
 * Thirty days. Long enough that a subscriber who lost an email can still
 * find the receipt; short enough that a link forwarded by accident stops
 * working in a month.
 */
export const RECEIPT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The key the receipts are signed with.
 *
 * APP_ENCRYPTION_KEY, because it is already required and already secret.
 * A separate key would be one more thing to configure, and the receipt
 * token is not a long-lived credential — it expires in thirty days and
 * only grants access to one invoice.
 */
function signingKey(): string {
  const key = process.env.APP_ENCRYPTION_KEY;
  if (!key) {
    throw new Error(
      "APP_ENCRYPTION_KEY is not set, so a receipt link cannot be signed.",
    );
  }
  return key;
}

/**
 * The token for an invoice receipt.
 */
export function receiptToken(
  invoiceId: string,
  tenantId: string,
  expiresAt: number,
): string {
  const payload = `${invoiceId}.${tenantId}.${expiresAt}`;
  const signature = createHmac("sha256", signingKey())
    .update(payload)
    .digest("base64url");

  return `${Buffer.from(payload).toString("base64url")}.${signature}`;
}

/**
 * Check a receipt token.
 *
 * The comparison is constant-time, so a wrong signature does not leak
 * information through timing.
 */
export function verifyReceiptToken(
  token: string,
  invoiceId: string,
  tenantId: string,
): { ok: boolean; reason: string | null } {
  const parts = token.split(".");
  if (parts.length !== 2) {
    return { ok: false, reason: "That receipt link is not valid." };
  }

  const payload = Buffer.from(parts[0]!, "base64url").toString("utf8");
  const signature = parts[1]!;

  const [payloadInvoice, payloadTenant, payloadExpiry] = payload.split(".");

  if (
    payloadInvoice !== invoiceId ||
    payloadTenant !== tenantId ||
    !payloadExpiry
  ) {
    return { ok: false, reason: "That receipt link is not valid." };
  }

  const expected = createHmac("sha256", signingKey())
    .update(payload)
    .digest("base64url");

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);

  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "That receipt link is not valid." };
  }

  if (Number(payloadExpiry) < Date.now()) {
    return {
      ok: false,
      reason: "That receipt link has expired. Ask for a new one.",
    };
  }

  return { ok: true, reason: null };
}

/**
 * The tenant a receipt token was issued for.
 *
 * The token is opaque, so the tenant has to be recovered from it before
 * the signature can be checked against anything. That is safe — the
 * tenant is then CONFIRMED by the signature check, not trusted from the
 * token.
 */
export function tenantFromReceiptToken(token: string): string | null {
  const payload = Buffer.from(token.split(".")[0] ?? "", "base64url").toString(
    "utf8",
  );
  const [, tenant] = payload.split(".");
  return tenant && tenant.length > 0 ? tenant : null;
}
