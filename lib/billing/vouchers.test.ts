/**
 * Tests for the voucher codes.
 *
 * The code is the product. It is read aloud at a counter, written on a
 * pad, and typed on a phone keyboard, so the things that matter are that
 * two codes do not collide, that the characters are ones people get right,
 * and that the same code always maps to the same account on the router.
 */
import { describe, it, expect } from "vitest";
import {
  generateVoucherCode,
  normaliseVoucherCode,
  looksLikeVoucherCode,
  makeUniqueCodes,
  voucherAccountName,
  voucherRadiusUsername,
  voucherExpiry,
  MAX_VOUCHER_BATCH,
} from "./vouchers";

describe("a voucher code", () => {
  it("is two groups of four", () => {
    const code = generateVoucherCode();
    expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  });

  it("has no characters people get wrong", () => {
    // 0/O, 1/I/L and the vowels are the ones a person reading a code
    // aloud writes down wrongly.
    for (let i = 0; i < 200; i++) {
      const code = generateVoucherCode();
      expect(code).not.toMatch(/[O0IL]/);
    }
  });

  it("is not the same code twice in a hundred draws", () => {
    const codes = new Set<string>();
    for (let i = 0; i < 100; i++) codes.add(generateVoucherCode());
    expect(codes.size).toBe(100);
  });
});

describe("reading a code back", () => {
  it("ignores the dashes and the case", () => {
    expect(normaliseVoucherCode("abcd-2345")).toBe("ABCD2345");
    expect(normaliseVoucherCode("  ABCD2345  ")).toBe("ABCD2345");
  });

  it("tells a typo from a code before the database is touched", () => {
    expect(looksLikeVoucherCode("ABCD-2345")).toBe(true);
    expect(looksLikeVoucherCode("ABCD2345")).toBe(true);
    // Too short.
    expect(looksLikeVoucherCode("ABC-2345")).toBe(false);
    // Contains a character the alphabet does not have.
    expect(looksLikeVoucherCode("ABCD-234O")).toBe(false);
    expect(looksLikeVoucherCode("ABCD-234I")).toBe(false);
    expect(looksLikeVoucherCode("ABCD-2341")).toBe(false);
  });
});

describe("the account a voucher becomes", () => {
  it("is derived from the code, so the same code is always the same account", () => {
    expect(voucherAccountName("ABCD-2345")).toBe("vabcd2345");
    expect(voucherAccountName("abcd2345")).toBe("vabcd2345");
  });

  it("is the same name on both sides of the wire", () => {
    expect(voucherRadiusUsername("ABCD-2345")).toBe(
      voucherAccountName("ABCD-2345"),
    );
  });
});

describe("a batch of codes", () => {
  it("makes as many as it is asked for", async () => {
    const codes = await makeUniqueCodes(new Set(), 25);
    expect(codes).toHaveLength(25);
    expect(new Set(codes).size).toBe(25);
  });

  it("does not repeat a code that is already sold", async () => {
    const sold = new Set([normaliseVoucherCode("ABCD-2345")]);
    const codes = await makeUniqueCodes(sold, 50);
    expect(codes).toHaveLength(50);
    for (const code of codes) {
      expect(sold.has(normaliseVoucherCode(code))).toBe(false);
    }
  });

  it("does not repeat a code inside its own batch", async () => {
    const codes = await makeUniqueCodes(new Set(), 200);
    const normalised = codes.map(normaliseVoucherCode);
    expect(new Set(normalised).size).toBe(normalised.length);
  });

  it("can make a batch as large as the limit allows", async () => {
    const codes = await makeUniqueCodes(new Set(), MAX_VOUCHER_BATCH);
    expect(codes).toHaveLength(MAX_VOUCHER_BATCH);
  });
});

describe("when a voucher runs out", () => {
  it("is a fixed number of days from now", () => {
    const now = new Date("2026-03-01T12:00:00.000Z");
    expect(voucherExpiry(now, 1).toISOString()).toBe("2026-03-02T12:00:00.000Z");
    expect(voucherExpiry(now, 7).toISOString()).toBe("2026-03-08T12:00:00.000Z");
    expect(voucherExpiry(now, 30).toISOString()).toBe("2026-03-31T12:00:00.000Z");
  });
});
