import { describe, it, expect } from "vitest";
import {
  decodeOtpHash,
  encodeOtpHash,
  generateOtpCode,
  hashOtpCode,
  isOtpConsumed,
  isOtpExpired,
  issueOtp,
  normalisePhone,
  OTP_MAX_ATTEMPTS,
  otpExpiresAt,
  otpPepper,
  renderOtpMessage,
  samePhone,
  verifyOtpCode,
  verifyOtp,
  type OtpRow,
  type OtpStore,
} from "./otp";

const PEPPER = "test-pepper";
const TENANT = "tenant-1";
const CUSTOMER = "customer-1";

/** An in-memory stand-in for the portal_otps table. */
function fakeOtpStore(): OtpStore & { rows: OtpRow[] } {
  const rows: OtpRow[] = [];
  let counter = 0;

  return {
    rows,
    async create(params) {
      counter += 1;
      const row: OtpRow = {
        id: `otp-${counter}`,
        tenantId: params.tenantId,
        customerId: params.customerId,
        codeHash: params.codeHash,
        expiresAt: params.expiresAt,
        consumedAt: null,
        createdAt: new Date(),
      };
      rows.push(row);
      return { id: row.id };
    },
    async findLatest(tenantId, customerId) {
      const mine = rows.filter(
        (r) => r.tenantId === tenantId && r.customerId === customerId,
      );
      return mine[mine.length - 1] ?? null;
    },
    async consume(tenantId, id) {
      const row = rows.find((r) => r.id === id && r.tenantId === tenantId);
      if (row && !row.consumedAt) row.consumedAt = new Date();
    },
    async recordFailure({ tenantId, id, hash, attempts }) {
      const row = rows.find((r) => r.id === id && r.tenantId === tenantId);
      if (row) row.codeHash = `${attempts}.${hash}`;
    },
    async countIssuedSince(tenantId, customerId, since) {
      return rows.filter(
        (r) =>
          r.tenantId === tenantId &&
          r.customerId === customerId &&
          r.createdAt >= since,
      ).length;
    },
  };
}

describe("generating a PIN", () => {
  it("is six digits", () => {
    expect(generateOtpCode()).toMatch(/^\d{6}$/);
  });

  it("is not always the same", () => {
    const codes = new Set(
      Array.from({ length: 50 }, () => generateOtpCode()),
    );
    expect(codes.size).toBeGreaterThan(1);
  });

  it("covers the whole range", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateOtpCode();
      for (const digit of code) {
        expect(digit).toMatch(/[0-9]/);
      }
    }
  });
});

describe("hashing a PIN", () => {
  it("is deterministic for the same pepper", () => {
    expect(hashOtpCode("123456", PEPPER)).toBe(
      hashOtpCode("123456", PEPPER),
    );
  });

  it("is different under a different pepper", () => {
    expect(hashOtpCode("123456", PEPPER)).not.toBe(
      hashOtpCode("123456", "other-pepper"),
    );
  });

  it("is a sha256 digest", () => {
    expect(hashOtpCode("123456", PEPPER)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("does not contain the PIN itself", () => {
    expect(hashOtpCode("123456", PEPPER)).not.toContain("123456");
  });

  it("rides the attempt counter in the same column", () => {
    const stored = encodeOtpHash("123456", 3, PEPPER);
    expect(stored).toMatch(/^3\.[0-9a-f]{64}$/);
    const decoded = decodeOtpHash(stored);
    expect(decoded?.attempts).toBe(3);
    expect(decoded?.hash).toBe(hashOtpCode("123456", PEPPER));
  });

  it("refuses a stored value it did not write", () => {
    expect(decodeOtpHash("not-a-hash")).toBeNull();
    expect(decodeOtpHash("1.abc")).toBeNull();
  });
});

describe("checking a PIN against a hash", () => {
  it("accepts the right code", () => {
    const hash = hashOtpCode("123456", PEPPER);
    expect(verifyOtpCode("123456", hash, PEPPER)).toBe(true);
  });

  it("refuses the wrong code", () => {
    const hash = hashOtpCode("123456", PEPPER);
    expect(verifyOtpCode("123457", hash, PEPPER)).toBe(false);
  });

  it("refuses a code checked under the wrong pepper", () => {
    const hash = hashOtpCode("123456", PEPPER);
    expect(verifyOtpCode("123456", hash, "other")).toBe(false);
  });
});

describe("expiry", () => {
  it("is ten minutes out by default", () => {
    const now = new Date("2026-03-29T08:30:00Z");
    const expires = otpExpiresAt(now);
    expect(expires.getTime() - now.getTime()).toBe(10 * 60 * 1000);
  });

  it("knows when it has run out", () => {
    const now = new Date("2026-03-29T08:30:00Z");
    expect(isOtpExpired(otpExpiresAt(now), now)).toBe(false);
    expect(isOtpExpired(otpExpiresAt(now), new Date(now.getTime() + 11 * 60 * 1000))).toBe(true);
  });

  it("knows when it has been used", () => {
    expect(isOtpConsumed(null)).toBe(false);
    expect(isOtpConsumed(new Date())).toBe(true);
  });
});

describe("phone numbers", () => {
  it("treats the local and international forms as the same", () => {
    expect(normalisePhone("0712345001")).toBe("254712345001");
    expect(normalisePhone("+254712345001")).toBe("254712345001");
    expect(normalisePhone("254712345001")).toBe("254712345001");
    expect(samePhone("0712345001", "254712345001")).toBe(true);
  });

  it("does not confuse two different handsets", () => {
    expect(samePhone("0712345001", "0712345002")).toBe(false);
  });
});

describe("issuing and verifying a PIN", () => {
  it("stores a hash, never the PIN", async () => {
    const store = fakeOtpStore();
    const issued = await issueOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
      pepper: PEPPER,
    });

    const stored = store.rows[0]!.codeHash;
    expect(stored).toMatch(/^0\.[0-9a-f]{64}$/);
    expect(stored).not.toBe(issued.code);
    expect(stored).not.toContain(issued.code);

    // The PIN's PREFIX is deliberately not checked here.
    //
    // "The hash does not contain the first three digits of the PIN" sounds
    // like a reasonable way to prove the PIN was not stored. It is not: a
    // three-digit run turns up by chance in a 64-character hex string
    // roughly 1.5% of the time, so the assertion fails on about one run in
    // sixty for reasons that have nothing to do with the code. It proved
    // nothing and it made the suite flaky.
    //
    // The shape assertion above is what actually establishes that the
    // stored value is a hash: 66 characters of hex, which no six-digit PIN
    // can be. The full-PIN check above is kept because a six-digit run
    // colliding with hex is vanishingly unlikely and the property is worth
    // stating.
  });

  it("accepts the right PIN", async () => {
    const store = fakeOtpStore();
    const issued = await issueOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
      pepper: PEPPER,
    });

    const result = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: issued.code,
      store,
      pepper: PEPPER,
    });
    expect(result.ok).toBe(true);
  });

  it("refuses the wrong PIN", async () => {
    const store = fakeOtpStore();
    await issueOtp({ tenantId: TENANT, customerId: CUSTOMER, store, pepper: PEPPER });

    const result = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: "000000",
      store,
      pepper: PEPPER,
    });
    expect(result.ok).toBe(false);
    expect(result.failure).toBe("wrong_code");
  });

  it("burns a PIN the moment it works", async () => {
    const store = fakeOtpStore();
    const issued = await issueOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
      pepper: PEPPER,
    });

    const first = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: issued.code,
      store,
      pepper: PEPPER,
    });
    expect(first.ok).toBe(true);

    // The same PIN a second time must not work.
    const second = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: issued.code,
      store,
      pepper: PEPPER,
    });
    expect(second.ok).toBe(false);
    expect(second.failure).toBe("consumed");
  });

  it("counts wrong guesses against the PIN", async () => {
    const store = fakeOtpStore();
    await issueOtp({ tenantId: TENANT, customerId: CUSTOMER, store, pepper: PEPPER });

    const first = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: "111111",
      store,
      pepper: PEPPER,
    });
    expect(first.attemptsRemaining).toBe(OTP_MAX_ATTEMPTS - 1);
    expect(decodeOtpHash(store.rows[0]!.codeHash)?.attempts).toBe(1);
  });

  it("locks the PIN after too many wrong guesses", async () => {
    const store = fakeOtpStore();
    const issued = await issueOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
      pepper: PEPPER,
    });

    for (let i = 0; i < OTP_MAX_ATTEMPTS; i += 1) {
      await verifyOtp({
        tenantId: TENANT,
        customerId: CUSTOMER,
        code: "999999",
        store,
        pepper: PEPPER,
      });
    }

    // Even the right PIN is refused now.
    const result = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: issued.code,
      store,
      pepper: PEPPER,
    });
    expect(result.ok).toBe(false);
    expect(result.failure).toBe("too_many_attempts");
  });

  it("refuses an expired PIN", async () => {
    const store = fakeOtpStore();
    const now = new Date("2026-03-29T08:30:00Z");
    const issued = await issueOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
      pepper: PEPPER,
      now,
    });

    const result = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: issued.code,
      store,
      pepper: PEPPER,
      now: new Date(now.getTime() + 11 * 60 * 1000),
    });
    expect(result.ok).toBe(false);
    expect(result.failure).toBe("expired");
  });

  it("refuses a PIN that was never issued", async () => {
    const store = fakeOtpStore();
    const result = await verifyOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      code: "123456",
      store,
      pepper: PEPPER,
    });
    expect(result.ok).toBe(false);
    expect(result.failure).toBe("not_found");
  });

  it("does not let one customer's PIN open another customer's account", async () => {
    const store = fakeOtpStore();
    const issued = await issueOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
      pepper: PEPPER,
    });

    const result = await verifyOtp({
      tenantId: TENANT,
      customerId: "customer-2",
      code: issued.code,
      store,
      pepper: PEPPER,
    });
    expect(result.ok).toBe(false);
    expect(result.failure).toBe("not_found");
  });

  it("does not let a PIN from one tenant open another tenant's account", async () => {
    const store = fakeOtpStore();
    const issued = await issueOtp({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
      pepper: PEPPER,
    });

    const result = await verifyOtp({
      tenantId: "tenant-2",
      customerId: CUSTOMER,
      code: issued.code,
      store,
      pepper: PEPPER,
    });
    expect(result.ok).toBe(false);
    expect(result.failure).toBe("not_found");
  });
});

describe("the pepper", () => {
  it("comes from the application encryption key", () => {
    expect(
      otpPepper({ APP_ENCRYPTION_KEY: "abc" }),
    ).toBe("abc");
  });

  it("falls back in development", () => {
    expect(otpPepper({}).length).toBeGreaterThan(0);
  });
});

describe("the message", () => {
  it("carries the PIN and how long it lasts", () => {
    const message = renderOtpMessage(
      "123456",
      new Date(Date.now() + 10 * 60 * 1000),
      "Demo Broadband",
    );
    expect(message).toContain("123456");
    expect(message).toContain("Demo Broadband");
    expect(message).toContain("10 minutes");
  });
});
