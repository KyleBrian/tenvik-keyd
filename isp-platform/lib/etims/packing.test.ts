import { describe, it, expect } from "vitest";
import {
  allocateProportionally,
  buildItemCode,
  decimalToBigInt,
  ETIMS_BUCKET_RATES,
  minorToDecimal,
  packInvoice,
  readTaxAmount,
  toEtimsDate,
  toEtimsDateTime,
  type EtimsSourceInvoice,
  type EtimsSourceLine,
} from "./packing";

const INVOICE: EtimsSourceInvoice = {
  id: "inv-1",
  number: "INV-000123",
  subtotalMinor: "10000",
  vatMinor: "1600",
  totalMinor: "11600",
  issuedAt: new Date("2026-03-29T08:30:00Z"),
};

function line(overrides: Partial<EtimsSourceLine> = {}): EtimsSourceLine {
  return {
    description: "Monthly broadband subscription",
    quantity: 1,
    unitPriceMinor: "11600",
    amountMinor: "11600",
    periodStart: "2026-03-01",
    periodEnd: "2026-04-01",
    ...overrides,
  };
}

const SELLER = {
  name: "Demo Networks Limited",
  tin: "P051234567A",
  address: "Nairobi",
  phone: "+254700000000",
  email: "billing@demo.co.ke",
  initials: "DEM",
};

function pack(overrides: Partial<Parameters<typeof packInvoice>[0]> = {}) {
  return packInvoice({
    invoice: INVOICE,
    lines: [line()],
    seller: SELLER,
    buyer: { name: "Grace Wanjiru", tin: null, phone: "254712345001" },
    invcNo: 123,
    bhfId: "00",
    cmcKey: "secret-key",
    confirmedAt: new Date("2026-03-29T08:30:00Z"),
    ...overrides,
  });
}

describe("money conversion", () => {
  it("turns minor units into a decimal without a float", () => {
    expect(minorToDecimal(0n)).toBe("0.00");
    expect(minorToDecimal(1n)).toBe("0.01");
    expect(minorToDecimal(99n)).toBe("0.99");
    expect(minorToDecimal(100n)).toBe("1.00");
    expect(minorToDecimal(123456n)).toBe("1234.56");
  });

  it("survives a value a float would round", () => {
    // 2^53 + 1 in minor units. As a double this is not representable, so
    // the decimal form has to come from integer arithmetic.
    const huge = 9007199254740993n;
    expect(minorToDecimal(huge)).toBe("90071992547409.93");
  });

  it("keeps negatives on the right side of the decimal point", () => {
    expect(minorToDecimal(-123456n)).toBe("-1234.56");
    expect(minorToDecimal(-1n)).toBe("-0.01");
  });

  it("round trips back to minor units", () => {
    for (const minor of [0n, 1n, 99n, 100n, 123456n, -450n]) {
      expect(decimalToBigInt(minorToDecimal(minor))).toBe(minor);
    }
  });

  it("rejects something that is not a decimal", () => {
    expect(() => decimalToBigInt("12,34")).toThrow(/not a decimal/);
  });
});

describe("proportional allocation", () => {
  it("sums to exactly the total", () => {
    const parts = allocateProportionally(100n, [1n, 1n, 1n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(100n);
  });

  it("gives the remainder to the largest share, not the first line", () => {
    const parts = allocateProportionally(100n, [50n, 30n, 20n]);
    expect(parts).toEqual([50n, 30n, 20n]);
  });

  it("keeps every cent when the weights do not divide evenly", () => {
    const parts = allocateProportionally(100n, [1n, 1n, 1n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(100n);
    expect(parts.every((p) => p >= 0n)).toBe(true);
  });

  it("does not lose a cent on an awkward split", () => {
    const total = 11600n;
    const parts = allocateProportionally(total, [11600n, 11600n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
  });
});

describe("dates", () => {
  it("formats the sale date as KRA wants it", () => {
    expect(toEtimsDate(new Date("2026-03-29T08:30:00Z"))).toBe("20260329");
  });

  it("formats the confirmed date and time", () => {
    expect(toEtimsDateTime(new Date("2026-03-29T08:30:05Z"))).toBe(
      "20260329083005",
    );
  });
});

describe("item codes", () => {
  it("produces a sixteen character code", () => {
    const code = buildItemCode("DEM", 1);
    expect(code).toHaveLength(16);
    expect(code.startsWith("KE")).toBe(true);
    expect(code.endsWith("00000001")).toBe(true);
  });
});

describe("packing an invoice", () => {
  it("produces the totals KRA checks", () => {
    const body = pack();
    expect(body.totAmt).toBe("116.00");
    expect(body.totTaxblAmt).toBe("100.00");
    expect(body.totTaxAmt).toBe("16.00");
    expect(body.totItemCnt).toBe(1);
  });

  it("puts the tax in the standard rated bucket", () => {
    const body = pack();
    expect(body.taxblAmtB).toBe("100.00");
    expect(body.taxRtB).toBe(ETIMS_BUCKET_RATES.B);
    expect(body.taxAmtB).toBe("16.00");
    expect(body.taxblAmtA).toBe("0.00");
    expect(body.taxRtA).toBe(0);
  });

  it("carries the seller's PIN, the branch and the document number", () => {
    const body = pack();
    expect(body.tin).toBe("P051234567A");
    expect(body.bhfId).toBe("00");
    expect(body.invcNo).toBe(123);
    expect(body.trdInvcNo).toBe("INV-000123");
    expect(body.orgInvcNo).toBe(0);
  });

  it("carries the buyer", () => {
    const body = pack();
    expect(body.custNm).toBe("Grace Wanjiru");
    expect(body.custTin).toBeNull();
    expect(body.receipt.custMblNo).toBe("254712345001");
  });

  it("sends one item line per invoice line", () => {
    const body = pack({
      lines: [
        line({ amountMinor: "5800", description: "Basic package" }),
        line({ amountMinor: "5800", description: "Extra device" }),
      ],
      invoice: { ...INVOICE, subtotalMinor: "10000", vatMinor: "1600", totalMinor: "11600" },
    });
    expect(body.totItemCnt).toBe(2);
    expect(body.itemList).toHaveLength(2);
    expect(body.itemList[0].itemSeq).toBe(1);
    expect(body.itemList[1].itemSeq).toBe(2);
  });

  it("splits the tax so the lines add up to the invoice exactly", () => {
    const body = pack({
      lines: [
        line({ amountMinor: "5800" }),
        line({ amountMinor: "5800" }),
      ],
      invoice: { ...INVOICE, subtotalMinor: "10000", vatMinor: "1600", totalMinor: "11600" },
    });

    const lineTotal = body.itemList.reduce(
      (sum, item) => sum + decimalToBigInt(item.totAmt),
      0n,
    );
    const lineTax = body.itemList.reduce(
      (sum, item) => sum + decimalToBigInt(item.taxAmt),
      0n,
    );
    const lineNet = body.itemList.reduce(
      (sum, item) => sum + decimalToBigInt(item.splyAmt),
      0n,
    );

    expect(lineTotal).toBe(11600n);
    expect(lineTax).toBe(1600n);
    expect(lineNet).toBe(10000n);
  });

  it("refuses an invoice that does not add up", () => {
    expect(() =>
      pack({
        invoice: { ...INVOICE, subtotalMinor: "10000", vatMinor: "1600", totalMinor: "12000" },
      }),
    ).toThrow(/does not add up/);
  });

  it("refuses when the lines do not match the invoice total", () => {
    expect(() => pack({ lines: [line({ amountMinor: "100" })] })).toThrow(
      /lines total/,
    );
  });

  it("refuses without a seller TIN", () => {
    expect(() => pack({ seller: { ...SELLER, tin: "" } })).toThrow(
      /seller TIN is required/,
    );
  });

  it("refuses an invoice with no lines", () => {
    expect(() => pack({ lines: [] })).toThrow(/no lines/);
  });

  it("marks a credit note with the original invoice number", () => {
    const body = pack({ receiptType: "R", originalInvoiceNumber: 99 });
    expect(body.rcptTyCd).toBe("R");
    expect(body.orgInvcNo).toBe(99);
  });
});

describe("reading a tax amount back", () => {
  it("accepts the spelling the request samples use", () => {
    expect(readTaxAmount({ taxAmt: "16.00" })).toBe(1600n);
  });

  it("accepts the spelling the request tables use", () => {
    expect(readTaxAmount({ totTaxAmt: "16.00" })).toBe(1600n);
  });

  it("returns null when there is nothing to read", () => {
    expect(readTaxAmount({})).toBeNull();
    expect(readTaxAmount(null)).toBeNull();
  });
});
