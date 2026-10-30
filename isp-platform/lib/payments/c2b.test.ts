import { describe, it, expect } from "vitest";
import {
  parseAmountMinor,
  readShortCode,
  resolveC2bCustomer,
  type C2bStore,
  type C2bTenant,
} from "./c2b";

/**
 * Two operators, each with its own account-number series, and one customer
 * in each. The account number "ACC-0001" exists on BOTH tenants — that is
 * the collision the old lookup could not see.
 */
const TENANTS: C2bTenant[] = [
  { id: "tenant-a", mpesaShortCode: "600001" },
  { id: "tenant-b", mpesaShortCode: "600002" },
];

function fakeStore(): C2bStore & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async listTenants() {
      return TENANTS;
    },
    async findByAccountNumber(tenantId, accountNumber) {
      reads.push(tenantId);
      if (tenantId === "tenant-a" && accountNumber === "ACC-0001") {
        return [
          {
            tenantId: "tenant-a",
            customerId: "cust-a",
            accountNumber: "ACC-0001",
            fullName: "Grace Wanjiru",
            phone: "254712345001",
          },
        ];
      }
      if (tenantId === "tenant-b" && accountNumber === "ACC-0001") {
        return [
          {
            tenantId: "tenant-b",
            customerId: "cust-b",
            accountNumber: "ACC-0001",
            fullName: "Peter Mwangi",
            phone: "254712345002",
          },
        ];
      }
      return [];
    },
  };
}

describe("resolving a C2B payment", () => {
  it("finds the customer on the only tenant that has them", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      { reference: "ACC-0001", msisdn: "254712345001" },
      store,
    );
    expect(match?.tenantId).toBe("tenant-a");
    expect(match?.customerId).toBe("cust-a");
  });

  it("does not credit the wrong tenant when the paybill says which one", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      {
        reference: "ACC-0001",
        msisdn: "254712345001",
        shortCode: "600002",
      },
      store,
    );
    // The paybill belongs to tenant-b, so tenant-a is never even queried.
    expect(match?.tenantId).toBe("tenant-b");
    expect(store.reads).not.toContain("tenant-a");
  });

  it("refuses an ambiguous reference rather than picking one", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      { reference: "ACC-0001" },
      store,
    );
    // Same account number, two operators, no paybill and no phone. There is
    // no correct answer, so there is no answer.
    expect(match).toBeNull();
  });

  it("uses the phone to disambiguate when the paybill is missing", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      { reference: "ACC-0001", msisdn: "254712345002" },
      store,
    );
    expect(match?.tenantId).toBe("tenant-b");
  });

  it("accepts a phone typed in the local form", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      { reference: "ACC-0001", msisdn: "0712345001" },
      store,
    );
    expect(match?.tenantId).toBe("tenant-a");
  });

  it("refuses when the phone belongs to somebody else", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      { reference: "ACC-0001", msisdn: "254719999999" },
      store,
    );
    expect(match).toBeNull();
  });

  it("accepts a payment made from another handset when the paybill is known", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      {
        reference: "ACC-0001",
        msisdn: "254719999999",
        shortCode: "600001",
      },
      store,
    );
    // People pay each other's bills. The paybill settles which operator,
    // and the paybill is not ambiguous.
    expect(match?.tenantId).toBe("tenant-a");
  });

  it("finds nothing for an account number that does not exist", async () => {
    const store = fakeStore();
    const match = await resolveC2bCustomer(
      { reference: "ACC-9999" },
      store,
    );
    expect(match).toBeNull();
  });

  it("finds nothing for an empty reference", async () => {
    const store = fakeStore();
    expect(await resolveC2bCustomer({ reference: "  " }, store)).toBeNull();
  });

  it("skips operators whose paybill does not match", async () => {
    const store = fakeStore();
    await resolveC2bCustomer(
      { reference: "ACC-0001", shortCode: "999999" },
      store,
    );
    expect(store.reads).toEqual([]);
  });
});

describe("reading the paybill out of a callback", () => {
  it("finds it under any of the known spellings", () => {
    expect(readShortCode({ BusinessShortCode: "600001" })).toBe("600001");
    expect(readShortCode({ OrgAccountCode: "600002" })).toBe("600002");
    expect(readShortCode({ ShortCode: "600003" })).toBe("600003");
    expect(readShortCode({ ServiceName: "600004" })).toBe("600004");
  });

  it("returns null when the callback carries none of them", () => {
    expect(readShortCode({})).toBeNull();
    expect(readShortCode({ BusinessShortCode: "   " })).toBeNull();
    expect(readShortCode({ BusinessShortCode: 12345 })).toBeNull();
  });
});

describe("the amount", () => {
  it("converts whole shillings to minor units", () => {
    expect(parseAmountMinor("100")).toBe(10000n);
    expect(parseAmountMinor("100.50")).toBe(10050n);
    expect(parseAmountMinor("100.5")).toBe(10050n);
    expect(parseAmountMinor("  250.75  ")).toBe(25075n);
  });

  it("handles a missing or malformed amount as zero", () => {
    expect(parseAmountMinor(undefined)).toBe(0n);
    expect(parseAmountMinor("")).toBe(0n);
    expect(parseAmountMinor("abc")).toBe(0n);
  });

  it("does not lose a cent to a float", () => {
    // 1234.57 is not representable as a double, so a numeric conversion
    // would round. The string conversion does not.
    expect(parseAmountMinor("1234.57")).toBe(123457n);
  });
});
