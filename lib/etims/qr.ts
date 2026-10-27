/**
 * The buyer-facing QR code payload.
 *
 * READ THIS BEFORE TRUSTING THE OUTPUT
 * -------------------------------------
 * The QR format below is NOT confirmed against a primary KRA source.
 *
 * KRA's OSCU specification defines the sales document, the fiscal stamp and
 * the receipt signature, but it does not define the URL a buyer scans. The
 * open-source clients agree on this point: the receipt URL format "isn't in
 * the specification" and the clients use the format KRA's own receipt pages
 * use.
 *
 *   https://github.com/MutaiT/etims  ("Places where KRA's specification
 *   disagrees with itself ... QR link. The receipt URL format isn't in the
 *   specification; the client uses the format KRA's receipt pages use.")
 *
 * Two independent implementations reconstruct the same shape:
 *
 *   https://{host}/common/link/etims/receipt/indexEtimsReceiptData?Data={tin}{bhfId}{rcptSign}
 *
 * with `host` being `etims.kra.go.ke` in production and `etims-sbx.kra.go.ke`
 * in the sandbox.
 *
 * That reconstruction is good enough to BUILD against and to print on a
 * test invoice. It is not good enough to put on a fiscal invoice a customer
 * uses for a VAT claim, because a VAT claim is validated against KRA's
 * records and a wrong URL fails to resolve.
 *
 * So this module does two different things on purpose:
 *
 *   - `buildEtimsQrPayload` always produces something, but labels it
 *     `unconfirmed` unless the caller has explicitly confirmed the format.
 *   - `buildCertifiedQrPayload` THROWS unless the format is confirmed. It is
 *     the only function allowed to produce a payload that is written to a
 *     fiscal invoice.
 *
 * The confirmation is a one-way switch: set ETIMS_QR_FORMAT_CONFIRMED=true
 * in the environment once the format has been checked against a KRA sandbox
 * receipt or a KRA confirmation letter. Until then the platform refuses to
 * mark an invoice as fiscalised, which is the correct behaviour — a missing
 * QR is a problem, an invalid QR is a worse one.
 */

import type { EtimsEnvironment } from "./packing";

/**
 * The version of the payload format this module builds.
 *
 * Bump it if the shape ever changes, so a stored payload can be traced back
 * to the format it was built with.
 */
export const ETIMS_QR_FORMAT_VERSION = "unconfirmed-v1";

/** Whether the format has been confirmed against KRA. */
export type EtimsQrConfirmation = "confirmed" | "unconfirmed";

export interface EtimsQrInput {
  /** The taxpayer PIN of the seller. */
  tin: string;
  /** The branch id the document was issued from. */
  bhfId: string;
  /** The fiscal signature KRA returned for the document. */
  rcptSign: string;
  environment: EtimsEnvironment;
  /**
   * Whether the format has been confirmed against a primary KRA source.
   * Callers that read this from configuration should pass `false` rather
   * than omit it, so the default is the safe one.
   */
  confirmed?: boolean;
}

export interface EtimsQrPayload {
  /** Whether this payload is cleared to go on a fiscal invoice. */
  status: EtimsQrConfirmation;
  /** The format version this payload was built with. */
  version: string;
  /**
   * The URL to encode. Present only for a confirmed payload — an
   * unconfirmed payload carries the candidate in `candidateUrl` so it can be
   * printed on a test document without being mistaken for a fiscal one.
   */
  url: string | null;
  /** The data the URL carries, without the host and path. */
  data: string;
  /** The reconstruction, always present, never certified on its own. */
  candidateUrl: string;
  /** Why this payload is not certified. Null when it is. */
  reason: string | null;
}

const HOSTS: Record<EtimsEnvironment, string> = {
  production: "etims.kra.go.ke",
  sandbox: "etims-sbx.kra.go.ke",
};

const RECEIPT_PATH = "/common/link/etims/receipt/indexEtimsReceiptData";

/**
 * The data the receipt page reads.
 *
 * The seller's PIN, the branch, and the fiscal signature, concatenated. This
 * is the part the reconstruction agrees on; only the surrounding URL is in
 * question.
 */
export function buildEtimsQrData(input: EtimsQrInput): string {
  if (!input.tin) throw new Error("eTIMS QR: the seller PIN is required.");
  if (!input.bhfId) throw new Error("eTIMS QR: the branch id is required.");
  if (!input.rcptSign) {
    throw new Error(
      "eTIMS QR: the receipt signature is required. An invoice cannot be " +
        "stamped with a QR code before KRA has signed it.",
    );
  }
  return `${input.tin}${input.bhfId}${input.rcptSign}`;
}

/**
 * The reconstructed receipt URL.
 *
 * Always built, never certified by itself. See the note at the top of this
 * file.
 */
export function buildCandidateUrl(input: EtimsQrInput): string {
  const data = buildEtimsQrData(input);
  const host = HOSTS[input.environment];
  return `https://${host}${RECEIPT_PATH}?Data=${encodeURIComponent(data)}`;
}

/**
 * Build a QR payload, certified or not.
 *
 * The `confirmed` flag is the only thing that separates the two. It is never
 * inferred — it has to be asserted by whoever checked the format.
 */
export function buildEtimsQrPayload(input: EtimsQrInput): EtimsQrPayload {
  const data = buildEtimsQrData(input);
  const candidateUrl = buildCandidateUrl(input);

  if (input.confirmed) {
    return {
      status: "confirmed",
      version: ETIMS_QR_FORMAT_VERSION,
      url: candidateUrl,
      data,
      candidateUrl,
      reason: null,
    };
  }

  return {
    status: "unconfirmed",
    version: ETIMS_QR_FORMAT_VERSION,
    url: null,
    data,
    candidateUrl,
    reason:
      "The buyer-facing QR payload format has not been confirmed against a " +
      "primary KRA source. KRA's OSCU specification does not define the " +
      "receipt URL, and the URL used here is a reconstruction from " +
      "independent client implementations. Confirm it against a KRA sandbox " +
      "receipt before it goes on a fiscal invoice.",
  };
}

/**
 * Build a QR payload for a fiscal invoice, or refuse.
 *
 * This is the only function the client is allowed to call when it writes to
 * `invoices.kra_qr_code`. It throws rather than return an unconfirmed
 * payload, because a fiscal invoice with a QR code that does not resolve is
 * worse than a fiscal invoice with no QR code at all.
 */
export function buildCertifiedQrPayload(input: EtimsQrInput): EtimsQrPayload {
  const payload = buildEtimsQrPayload(input);
  if (payload.status !== "confirmed") {
    throw new Error(
      `eTIMS QR: refusing to produce a certified payload. ${payload.reason ?? ""}`.trim(),
    );
  }
  return payload;
}

/**
 * Whether the format is confirmed, according to the environment.
 *
 * The switch is one-way on purpose. Turning it off after invoices have gone
 * out with a confirmed QR would be a strange thing to do.
 */
export function isQrFormatConfirmed(env: {
  [key: string]: string | undefined;
}): boolean {
  return env.ETIMS_QR_FORMAT_CONFIRMED === "true";
}
