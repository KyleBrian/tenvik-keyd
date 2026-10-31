import { describe, it, expect } from "vitest";
import {
  computeBalance,
  findCustomerForSignIn,
  formatBytes,
  loadPortalOverview,
  usageBytes,
  type PortalCustomer,
  type PortalInvoice,
  type PortalPayment,
  type PortalStore,
  type PortalSubscription,
  type PortalUsage,
} from "./data";

const TENANT = "tenant-1";
const OTHER_TENANT = "tenant-2";

/**
 * A store that behaves like the real one: every read is filtered by the
 * customer id it is given, and by the tenant.
 *
 * It also records every call, so a test can assert WHICH customer the
 * portal asked for. If somebody changed the portal to read "all invoices"
 * or to pass a customer id from somewhere else, the record would show it.
 */
function fakeStore(): PortalStore & {
  calls: { method: string; tenantId: string; customerId: string }[];
} {
  const calls: { method: string; tenantId: string; customerId: string }[] = [];

  const customers: PortalCustomer[] = [
    {
      id: "cust-a",
      accountNumber: "ACC-0001",
      fullName: "Grace Wanjiru",
      phone: "254712345001",
      email: "acc1@example.co.ke",
      status: "active",
    },
    {
      id: "cust-b",
      accountNumber: "ACC-0002",
      fullName: "Peter Mwangi",
      phone: "254712345002",
      email: "acc2@example.co.ke",
      status: "active",
    },
  ];

  const invoices: PortalInvoice[] = [
    {
      id: "inv-a",
      number: "INV-000101",
      status: "open",
      issuedAt: new Date("2026-03-01T00:00:00Z"),
      dueAt: new Date("2026-04-01T00:00:00Z"),
      subtotalMinor: 10000n,
      vatMinor: 1600n,
      totalMinor: 11600n,
      currency: "KES",
    },
    {
      id: "inv-b",
      number: "INV-000102",
      status: "open",
      issuedAt: new Date("2026-03-01T00:00:00Z"),
      dueAt: new Date("2026-04-01T00:00:00Z"),
      subtotalMinor: 5000n,
      vatMinor: 800n,
      totalMinor: 5800n,
      currency: "KES",
    },
  ];

  const subscriptions: PortalSubscription[] = [
    {
      id: "sub-a",
      status: "active",
      siteName: "Nairobi West",
      siteCode: "NRB-WEST",
      currentPeriodStart: new Date("2026-03-01T00:00:00Z"),
      currentPeriodEnd: new Date("2026-04-01T00:00:00Z"),
      isTrial: false,
      trialEndsAt: null,
      autoRenew: true,
      plan: {
        id: "plan-a",
        name: "Home 10 Mbps",
        slug: "home-10mbps",
        description: null,
        priceMinor: 11600n,
        downloadKbps: 10240,
        uploadKbps: 2048,
        dataCapBytes: 100n * 1024n * 1024n * 1024n,
      },
    },
  ];

  const usage: PortalUsage[] = [
    {
      subscriptionId: "sub-a",
      periodStart: new Date("2026-03-01T00:00:00Z"),
      periodEnd: new Date("2026-04-01T00:00:00Z"),
      inputOctets: 5n * 1024n * 1024n * 1024n,
      outputOctets: 1n * 1024n * 1024n * 1024n,
      sessionSeconds: 3600,
    },
  ];

  const payments: PortalPayment[] = [];

  // Which customer owns which row. The real database enforces this with
  // the customerId column.
  const ownerOf = {
    "inv-a": "cust-a",
    "inv-b": "cust-b",
    "sub-a": "cust-a",
  } as const;

  const record = (method: string, tenantId: string, customerId: string) => {
    calls.push({ method, tenantId, customerId });
  };

  return {
    calls,
    async getCustomer(tenantId, customerId) {
      record("getCustomer", tenantId, customerId);
      if (tenantId !== TENANT) return null;
      return customers.find((c) => c.id === customerId) ?? null;
    },
    async listInvoices(tenantId, customerId) {
      record("listInvoices", tenantId, customerId);
      if (tenantId !== TENANT) return [];
      return invoices.filter((i) => ownerOf[i.id as keyof typeof ownerOf] === customerId);
    },
    async listSubscriptions(tenantId, customerId) {
      record("listSubscriptions", tenantId, customerId);
      if (tenantId !== TENANT) return [];
      return subscriptions.filter((s) => ownerOf[s.id as keyof typeof ownerOf] === customerId);
    },
    async listUsage(tenantId, customerId) {
      record("listUsage", tenantId, customerId);
      if (tenantId !== TENANT) return [];
      const subs = subscriptions.filter(
        (s) => ownerOf[s.id as keyof typeof ownerOf] === customerId,
      );
      return usage.filter((u) => subs.some((s) => s.id === u.subscriptionId));
    },
    async listPayments(tenantId, customerId) {
      record("listPayments", tenantId, customerId);
      if (tenantId !== TENANT) return [];
      return payments.filter((p) => p.id.includes(customerId));
    },
    async findByAccountNumber(tenantId, accountNumber) {
      record("findByAccountNumber", tenantId, accountNumber);
      if (tenantId !== TENANT) return [];
      return customers.filter((c) => c.accountNumber === accountNumber);
    },
  };
}

describe("the balance", () => {
  const invoice = (
    id: string,
    status: string,
    totalMinor: bigint,
  ): PortalInvoice => ({
    id,
    number: id,
    status,
    issuedAt: new Date(),
    dueAt: new Date(),
    subtotalMinor: totalMinor,
    vatMinor: 0n,
    totalMinor,
    currency: "KES",
  });

  const payment = (
    id: string,
    status: string,
    amountMinor: bigint,
  ): PortalPayment => ({
    id,
    amountMinor,
    status,
    createdAt: new Date(),
    settledAt: null,
    mpesaReceiptNumber: null,
  });

  it("is what is owed when nothing has been paid", () => {
    const balance = computeBalance([invoice("a", "open", 11600n)], []);
    expect(balance.dueMinor).toBe(11600n);
    expect(balance.creditMinor).toBe(0n);
  });

  it("subtracts settled payments", () => {
    const balance = computeBalance(
      [invoice("a", "open", 11600n)],
      [payment("p", "completed", 5000n)],
    );
    expect(balance.dueMinor).toBe(6600n);
  });

  it("ignores a paid invoice", () => {
    const balance = computeBalance([invoice("a", "paid", 11600n)], []);
    expect(balance.dueMinor).toBe(0n);
  });

  it("counts an overdue invoice as owed", () => {
    const balance = computeBalance([invoice("a", "overdue", 11600n)], []);
    expect(balance.dueMinor).toBe(11600n);
  });

  it("shows a credit rather than a negative bill", () => {
    const balance = computeBalance(
      [invoice("a", "open", 11600n)],
      [payment("p", "completed", 20000n)],
    );
    expect(balance.dueMinor).toBe(0n);
    expect(balance.creditMinor).toBe(8400n);
  });

  it("ignores a payment that never settled", () => {
    const balance = computeBalance(
      [invoice("a", "open", 11600n)],
      [payment("p", "failed", 11600n)],
    );
    expect(balance.dueMinor).toBe(11600n);
  });
});

describe("finding the customer for a PIN", () => {
  it("matches on the account number and the phone", async () => {
    const store = fakeStore();
    const customer = await findCustomerForSignIn({
      tenantId: TENANT,
      accountNumber: "ACC-0001",
      phone: "254712345001",
      store,
    });
    expect(customer?.id).toBe("cust-a");
  });

  it("matches a phone typed in the local form", async () => {
    const store = fakeStore();
    const customer = await findCustomerForSignIn({
      tenantId: TENANT,
      accountNumber: "ACC-0001",
      phone: "0712345001",
      store,
    });
    expect(customer?.id).toBe("cust-a");
  });

  it("does not match when the phone is somebody else's", async () => {
    const store = fakeStore();
    const customer = await findCustomerForSignIn({
      tenantId: TENANT,
      accountNumber: "ACC-0001",
      phone: "254712345002",
      store,
    });
    expect(customer).toBeNull();
  });

  it("does not match across a tenant boundary", async () => {
    const store = fakeStore();
    const customer = await findCustomerForSignIn({
      tenantId: OTHER_TENANT,
      accountNumber: "ACC-0001",
      phone: "254712345001",
      store,
    });
    expect(customer).toBeNull();
  });
});

describe("the overview", () => {
  it("returns the customer's own data", async () => {
    const store = fakeStore();
    const overview = await loadPortalOverview({
      tenantId: TENANT,
      customerId: "cust-a",
      store,
    });

    expect(overview?.customer.id).toBe("cust-a");
    expect(overview?.invoices.map((i) => i.id)).toEqual(["inv-a"]);
    expect(overview?.subscriptions.map((s) => s.id)).toEqual(["sub-a"]);
  });

  it("never returns another customer's rows", async () => {
    const store = fakeStore();
    const overview = await loadPortalOverview({
      tenantId: TENANT,
      customerId: "cust-a",
      store,
    });

    const everything = JSON.stringify(overview, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    );
    expect(everything).not.toContain("Peter Mwangi");
    expect(everything).not.toContain("INV-000102");
  });

  it("asks the store for THIS customer every single time", async () => {
    const store = fakeStore();
    await loadPortalOverview({
      tenantId: TENANT,
      customerId: "cust-a",
      store,
    });

    expect(store.calls.length).toBeGreaterThan(0);
    for (const call of store.calls) {
      if (call.method === "findByAccountNumber") continue;
      expect(call.customerId).toBe("cust-a");
      expect(call.tenantId).toBe(TENANT);
    }
  });

  it("returns nothing for a customer that is not on this tenant", async () => {
    const store = fakeStore();
    const overview = await loadPortalOverview({
      tenantId: OTHER_TENANT,
      customerId: "cust-a",
      store,
    });
    expect(overview).toBeNull();
  });
});

describe("usage", () => {
  it("adds the octets up", () => {
    const totals = usageBytes([
      {
        subscriptionId: "sub-a",
        periodStart: new Date(),
        periodEnd: new Date(),
        inputOctets: 100n,
        outputOctets: 50n,
        sessionSeconds: 10,
      },
    ]);
    expect(totals.totalOctets).toBe(150n);
  });

  it("renders a readable size", () => {
    expect(formatBytes(0n)).toBe("0 B");
    expect(formatBytes(1024n)).toBe("1.0 KB");
    expect(formatBytes(1024n * 1024n)).toBe("1.0 MB");
    expect(formatBytes(1024n * 1024n * 1024n)).toBe("1.0 GB");
  });
});
