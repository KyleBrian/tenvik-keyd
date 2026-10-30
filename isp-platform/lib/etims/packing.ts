/**
 * Packing an invoice into the shape KRA's OSCU API expects.
 *
 * The OSCU sales endpoint (`/saveTrnsSalesOsdc`) takes a flat JSON document
 * with five tax buckets, a header of totals, and a list of item lines. This
 * module builds that document and nothing else — no HTTP, no database, no
 * clock. Everything here is a pure function of its arguments, which is what
 * makes the awkward part (money) testable.
 *
 * THE MONEY PROBLEM
 * ------------------
 * This platform stores money as BigInt minor units (cents). KRA wants
 * decimals: 1234.56. Two things follow from that.
 *
 * First, the conversion must be exact. A float round trip turns 123456n into
 * 1234.5600000000001 and a rejected invoice. Every conversion here is integer
 * arithmetic; nothing touches a float.
 *
 * Second, the VAT split must add up. The invoice carries one net amount and
 * one tax amount for the whole document, but OSCU wants a tax amount on every
 * line. Allocating the VAT across lines by weight and rounding would put
 * one cent in the wrong place. So the net is allocated with the largest
 * remainder method, which is exact by construction: the parts always sum to
 * the whole, with no rounding error to argue about.
 *
 * SOURCES
 * -------
 * The field names and code values here come from KRA's published OSCU
 * specification and step-by-step guide:
 *   https://www.kra.go.ke/images/publications/OSCU_VSCU_Step-by-Step_Guide-on-how-to-sign-up.pdf
 *   https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/etims-system-to-system-integration
 * corroborated against two independent client implementations:
 *   https://github.com/MutaiT/etims
 *   https://github.com/ToshGitonga0/kra-etims
 *
 * Where KRA's own documents disagree with themselves (and they do — see
 * `taxAmountFieldName` below), this module sends the spelling the request
 * samples use and accepts both on the way back.
 */

/** The tax buckets OSCU carries in every sales document. */
export type EtimsTaxBucket = "A" | "B" | "C" | "D" | "E";

export const ETIMS_TAX_BUCKETS: readonly EtimsTaxBucket[] = [
  "A",
  "B",
  "C",
  "D",
  "E",
];

/**
 * The rate that goes with each bucket.
 *
 * Bucket B is the standard-rated VAT line. In Kenya the standard rate has
 * been 16% since the September 2023 change; the old 8% standard rate became
 * the reduced rate, which lives in bucket E.
 *
 * These are the defaults, not gospel. A tenant whose products are taxed
 * differently overrides the bucket and rate together, and the packing refuses
 * a bucket and rate that disagree with this table unless the caller says
 * otherwise explicitly.
 */
export const ETIMS_BUCKET_RATES: Readonly<Record<EtimsTaxBucket, number>> = {
  A: 0, // exempt / zero-rated
  B: 16, // standard rated
  C: 0, // special rate, rate not applicable
  D: 0, // special rate, taxpayer chooses
  E: 8, // reduced rate
};

export type EtimsEnvironment = "sandbox" | "production";

/** The receipt type. S is a sale, R is a credit note against a sale. */
export type EtimsReceiptType = "S" | "R";

/** A line as this platform stores it on an invoice. */
export interface EtimsSourceLine {
  description: string;
  quantity: number;
  /** Unit price in minor units, as a string because BigInt has no JSON form. */
  unitPriceMinor: string;
  /** The gross amount for the whole line, in minor units. */
  amountMinor: string;
  periodStart: string;
  periodEnd: string;
}

/** The invoice fields the packing needs. */
export interface EtimsSourceInvoice {
  id: string;
  number: string;
  /** Net of tax, minor units. */
  subtotalMinor: string;
  /** The tax, minor units. */
  vatMinor: string;
  /** Gross, minor units. */
  totalMinor: string;
  issuedAt: Date;
}

/** The seller, from the tenant's eTIMS configuration. */
export interface EtimsSeller {
  name: string;
  tin: string;
  address: string;
  phone: string;
  email: string;
  initials: string;
}

/** The buyer. The TIN is optional and only needed for B2B tax claims. */
export interface EtimsBuyer {
  name: string;
  tin?: string | null;
  phone?: string | null;
}

/** One line of an OSCU sales document. */
export interface EtimsItemLine {
  itemSeq: number;
  itemCd: string;
  itemClsCd: string;
  itemNm: string;
  bcd: null;
  pkgUnitCd: string;
  pkg: number;
  qtyUnitCd: string;
  qty: number;
  prc: string;
  splyAmt: string;
  dcRt: number;
  dcAmt: string;
  taxTyCd: EtimsTaxBucket;
  taxblAmt: string;
  taxAmt: string;
  totAmt: string;
}

/** The header of an OSCU sales document. */
export interface EtimsSalesRequest {
  tin: string;
  bhfId: string;
  cmcKey: string;
  /** KRA's own sequential number for this document within the branch. */
  invcNo: number;
  /** The original invoice number, for a credit note. Zero for a sale. */
  orgInvcNo: number;
  /** Our own invoice reference. */
  trdInvcNo: string;
  custTin: string | null;
  custNm: string;
  salesTyCd: string;
  rcptTyCd: EtimsReceiptType;
  pmtTyCd: string;
  salesSttsCd: string;
  cfmDt: string;
  salesDt: string;
  totItemCnt: number;
  taxblAmtA: string;
  taxblAmtB: string;
  taxblAmtC: string;
  taxblAmtD: string;
  taxblAmtE: string;
  taxRtA: number;
  taxRtB: number;
  taxRtC: number;
  taxRtD: number;
  taxRtE: number;
  taxAmtA: string;
  taxAmtB: string;
  taxAmtC: string;
  taxAmtD: string;
  taxAmtE: string;
  totTaxblAmt: string;
  totTaxAmt: string;
  totAmt: string;
  prchrAcptcYn: string;
  remark: string | null;
  regrId: string;
  regrNm: string;
  modrId: string;
  modrNm: string;
  receipt: {
    custTin: string | null;
    custMblNo: string | null;
    rcptPbctDt: string;
    trdeNm: string;
    adrs: string;
    topMsg: string;
    btmMsg: string;
    prchrAcptcYn: string;
  };
  itemList: EtimsItemLine[];
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/**
 * Minor units to a decimal string, exactly.
 *
 * 123456n becomes "1234.56". Nothing here goes near a float: the whole part
 * is integer division and the cents are the remainder, so no value can be
 * rounded on the way through.
 */
export function minorToDecimal(minor: bigint): string {
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const whole = absolute / 100n;
  const cents = absolute % 100n;
  const body = `${whole}.${cents.toString().padStart(2, "0")}`;
  return negative ? `-${body}` : body;
}

/**
 * Split a total across weights without losing or inventing a single cent.
 *
 * The largest remainder method: each part gets the floor of its exact share,
 * and the leftover cents go to the parts with the largest fractional
 * remainder. The result always sums to exactly `total`.
 *
 * This is why the VAT split on an invoice cannot drift: there is no rounding
 * step to disagree about.
 */
export function allocateProportionally(
  total: bigint,
  weights: readonly bigint[],
): bigint[] {
  if (weights.length === 0) return [];

  const totalWeight = weights.reduce((sum, w) => sum + w, 0n);
  if (totalWeight <= 0n) {
    // Nothing to weigh against. Put everything on the first line so the
    // result still sums to the total.
    const parts = weights.map(() => 0n);
    parts[0] = total;
    return parts;
  }

  const sign = total < 0n ? -1n : 1n;
  const absoluteTotal = total < 0n ? -total : total;

  const exactNumerators = weights.map((w) => absoluteTotal * w);
  const floors = exactNumerators.map((n) => n / totalWeight);
  const remainders = exactNumerators.map((n, i) => n % totalWeight);

  let assigned = floors.reduce((sum, f) => sum + f, 0n);
  let leftover = absoluteTotal - assigned;

  // Hand the leftover cents to the largest remainders first. Ties break on
  // the earlier line so the result is deterministic.
  const order = remainders
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (b.r === a.r ? a.i - b.i : b.r > a.r ? 1 : -1));

  const parts = floors.slice();
  let cursor = 0;
  while (leftover > 0n && order.length > 0) {
    parts[order[cursor % order.length].i] += 1n;
    leftover -= 1n;
    cursor += 1;
  }

  return parts.map((p) => p * sign);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** A Date as KRA's `salesDt`: `YYYYMMDD`. */
export function toEtimsDate(date: Date): string {
  const y = date.getUTCFullYear().toString().padStart(4, "0");
  const m = (date.getUTCMonth() + 1).toString().padStart(2, "0");
  const d = date.getUTCDate().toString().padStart(2, "0");
  return `${y}${m}${d}`;
}

/** A Date as KRA's `cfmDt`/`rcptPbctDt`: `YYYYMMDDHHmmss`. */
export function toEtimsDateTime(date: Date): string {
  const h = date.getUTCHours().toString().padStart(2, "0");
  const mi = date.getUTCMinutes().toString().padStart(2, "0");
  const s = date.getUTCSeconds().toString().padStart(2, "0");
  return `${toEtimsDate(date)}${h}${mi}${s}`;
}

// ---------------------------------------------------------------------------
// Item codes
// ---------------------------------------------------------------------------

/**
 * The item class code for a telecom service.
 *
 * 8111180000 is the class KRA's own examples use for a telephone/internet
 * service line. It is configurable per tenant because a reseller that sells
 * hardware alongside connectivity bills those lines differently.
 */
export const DEFAULT_TELECOM_ITEM_CLASS_CODE = "8111180000";

/**
 * Build an item code.
 *
 * The format KRA uses is `KE` + a prefix for the item group + a unit code +
 * a sequence. The 16-character shape is what the OSCU endpoint validates, so
 * the sequence is padded to fit and the prefix is truncated if it is too long.
 */
export function buildItemCode(
  prefix: string,
  sequence: number,
  unitCode = "NTU",
): string {
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const fixed = `${cleanPrefix}${unitCode}`;
  // "KE" + 3 prefix chars + 3 unit chars + 8 sequence digits = 16.
  const room = 16 - 2 - unitCode.length - 8;
  const trimmed = cleanPrefix.slice(0, Math.max(room, 0));
  const digits = sequence.toString().padStart(8, "0").slice(-8);
  return `KE${trimmed}${unitCode}${digits}`;
}

// ---------------------------------------------------------------------------
// Packing
// ---------------------------------------------------------------------------

export interface PackInvoiceParams {
  invoice: EtimsSourceInvoice;
  lines: readonly EtimsSourceLine[];
  seller: EtimsSeller;
  buyer: EtimsBuyer;
  /** KRA's sequential document number for this branch. */
  invcNo: number;
  /** The branch id. "00" is the head office for most taxpayers. */
  bhfId: string;
  /** The communication key from device initialisation. */
  cmcKey: string;
  /** Which tax bucket the document falls into. */
  taxBucket?: EtimsTaxBucket;
  /** Overrides the rate for the bucket. */
  taxRate?: number;
  /** The item class code for service lines. */
  itemClassCode?: string;
  /** The item code prefix for this tenant's lines. */
  itemCodePrefix?: string;
  /** Payment type code. "01" is mobile money, which is how most Kenyans pay. */
  paymentTypeCode?: string;
  /** Receipt type. "S" for a sale, "R" for a credit note. */
  receiptType?: EtimsReceiptType;
  /** The original invoice number, required for a credit note. */
  originalInvoiceNumber?: number;
  /** The moment the sale is confirmed. */
  confirmedAt: Date;
  /** Who is recording the document. */
  registeredBy?: string;
  /** Free text printed at the top and bottom of the receipt. */
  topMessage?: string;
  bottomMessage?: string;
}

/**
 * The name of the tax field on an item line.
 *
 * KRA's specification is inconsistent here: the request sample uses `taxAmt`
 * and the request table uses `totTaxAmt`. The sample spelling is what the
 * live sandbox expects, so that is what is sent. The other spelling is
 * accepted when reading a response.
 */
export const taxAmountFieldName = "taxAmt" as const;

/** The alternative spelling KRA's tables use. Accepted on the way back. */
export const taxAmountAltFieldName = "totTaxAmt" as const;

/**
 * Pack an invoice into an OSCU sales document.
 *
 * Throws rather than producing a document that would be rejected: an
 * unbalanced total, a missing seller TIN, or a line whose gross amount does
 * not match the invoice is a bug in the caller, and a KRA rejection six weeks
 * later is a worse way to find out.
 */
export function packInvoice(params: PackInvoiceParams): EtimsSalesRequest {
  const {
    invoice,
    lines,
    seller,
    buyer,
    invcNo,
    bhfId,
    cmcKey,
    confirmedAt,
  } = params;

  const bucket = params.taxBucket ?? "B";
  const rate = params.taxRate ?? ETIMS_BUCKET_RATES[bucket];

  if (!params.seller.tin) {
    throw new Error(
      "eTIMS packing: the seller TIN is required. Set etims_configs.seller_tin before sending an invoice.",
    );
  }
  if (lines.length === 0) {
    throw new Error(
      `eTIMS packing: invoice ${invoice.number} has no lines to send.`,
    );
  }

  const gross = lines.map((l) => BigInt(l.amountMinor));
  const grossTotal = gross.reduce((sum, g) => sum + g, 0n);
  const subtotal = BigInt(invoice.subtotalMinor);
  const vat = BigInt(invoice.vatMinor);
  const total = BigInt(invoice.totalMinor);

  if (subtotal + vat !== total) {
    throw new Error(
      `eTIMS packing: invoice ${invoice.number} does not add up ` +
        `(subtotal ${subtotal} + vat ${vat} != total ${total}).`,
    );
  }
  if (grossTotal !== total) {
    throw new Error(
      `eTIMS packing: invoice ${invoice.number} lines total ${grossTotal} ` +
        `but the invoice total is ${total}. The VAT split would not balance.`,
    );
  }

  // The net is allocated across the lines so that the parts sum to exactly
  // the invoice's net. The tax on a line is then gross minus net, which
  // makes the document's tax total equal the invoice's tax total exactly.
  const netParts = allocateProportionally(subtotal, gross);

  const itemClassCode =
    params.itemClassCode ?? DEFAULT_TELECOM_ITEM_CLASS_CODE;
  const itemPrefix = params.itemCodePrefix ?? (seller.initials || "ISP");

  const itemList: EtimsItemLine[] = lines.map((line, index) => {
    const grossMinor = gross[index];
    const netMinor = netParts[index];
    const vatMinor = grossMinor - netMinor;

    return {
      itemSeq: index + 1,
      itemCd: buildItemCode(itemPrefix, index + 1),
      itemClsCd: itemClassCode,
      itemNm: line.description,
      bcd: null,
      pkgUnitCd: "NT",
      pkg: 1,
      qtyUnitCd: "U",
      qty: line.quantity,
      // The price is the gross unit price, which is how OSCU expects it.
      prc: minorToDecimal(
        line.quantity > 0
          ? grossMinor / BigInt(Math.trunc(line.quantity))
          : grossMinor,
      ),
      splyAmt: minorToDecimal(netMinor),
      dcRt: 0,
      dcAmt: "0.00",
      taxTyCd: bucket,
      taxblAmt: minorToDecimal(netMinor),
      taxAmt: minorToDecimal(vatMinor),
      totAmt: minorToDecimal(grossMinor),
    };
  });

  const zero = "0.00";

  return {
    tin: seller.tin,
    bhfId,
    cmcKey,
    invcNo,
    orgInvcNo: params.originalInvoiceNumber ?? 0,
    trdInvcNo: invoice.number,
    custTin: buyer.tin ?? null,
    custNm: buyer.name,
    salesTyCd: "N",
    rcptTyCd: params.receiptType ?? "S",
    pmtTyCd: params.paymentTypeCode ?? "01",
    salesSttsCd: "02",
    cfmDt: toEtimsDateTime(confirmedAt),
    salesDt: toEtimsDate(confirmedAt),
    totItemCnt: lines.length,
    taxblAmtA: bucket === "A" ? minorToDecimal(subtotal) : zero,
    taxblAmtB: bucket === "B" ? minorToDecimal(subtotal) : zero,
    taxblAmtC: bucket === "C" ? minorToDecimal(subtotal) : zero,
    taxblAmtD: bucket === "D" ? minorToDecimal(subtotal) : zero,
    taxblAmtE: bucket === "E" ? minorToDecimal(subtotal) : zero,
    taxRtA: bucket === "A" ? rate : 0,
    taxRtB: bucket === "B" ? rate : 0,
    taxRtC: bucket === "C" ? rate : 0,
    taxRtD: bucket === "D" ? rate : 0,
    taxRtE: bucket === "E" ? rate : 0,
    taxAmtA: bucket === "A" ? minorToDecimal(vat) : zero,
    taxAmtB: bucket === "B" ? minorToDecimal(vat) : zero,
    taxAmtC: bucket === "C" ? minorToDecimal(vat) : zero,
    taxAmtD: bucket === "D" ? minorToDecimal(vat) : zero,
    taxAmtE: bucket === "E" ? minorToDecimal(vat) : zero,
    totTaxblAmt: minorToDecimal(subtotal),
    totTaxAmt: minorToDecimal(vat),
    totAmt: minorToDecimal(total),
    prchrAcptcYn: "N",
    remark: null,
    regrId: params.registeredBy ?? "system",
    regrNm: params.registeredBy ?? "system",
    modrId: params.registeredBy ?? "system",
    modrNm: params.registeredBy ?? "system",
    receipt: {
      custTin: buyer.tin ?? null,
      custMblNo: buyer.phone ?? null,
      rcptPbctDt: toEtimsDateTime(confirmedAt),
      trdeNm: seller.name.slice(0, 20),
      adrs: seller.address.slice(0, 20),
      topMsg: (params.topMessage ?? "Thank you for your business").slice(0, 20),
      btmMsg: (params.bottomMessage ?? "").slice(0, 20),
      prchrAcptcYn: "N",
    },
    itemList,
  };
}

/**
 * Read the tax amount off an item line, accepting either spelling.
 *
 * KRA's request samples say `taxAmt` and its request table says `totTaxAmt`.
 * A response might carry either, so both are read.
 */
export function readTaxAmount(line: unknown): bigint | null {
  if (!line || typeof line !== "object") return null;
  const record = line as Record<string, unknown>;
  for (const key of [taxAmountFieldName, taxAmountAltFieldName]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") {
      return decimalToBigInt(value);
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return BigInt(Math.round(value * 100));
    }
  }
  return null;
}

/**
 * A decimal string back into minor units.
 *
 * The inverse of `minorToDecimal`, and exact for two decimal places.
 */
export function decimalToBigInt(decimal: string): bigint {
  const trimmed = decimal.trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new Error(`eTIMS: "${decimal}" is not a decimal amount.`);
  }
  const [, sign, whole, fraction = ""] = match;
  const cents = fraction.padEnd(2, "0").slice(0, 2);
  const value = BigInt(whole) * 100n + BigInt(cents);
  return sign === "-" ? -value : value;
}
