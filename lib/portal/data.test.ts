import assert from "node:assert/strict";
import test from "node:test";
import {
  computeBalance,
  formatBytes,
  loadPortalOverview,
  type PortalStore,
} from "./data";

const calls: string[] = [];
const store: PortalStore = {
  async getCustomer(tenantId, customerId) {
    calls.push(`customer:${tenantId}:${customerId}`);
    return {
      id: customerId,
      accountNumber: "ACC-0001",
      fullName: "Portal Customer",
      phone: null,
      email: null,
      status: "active",
    };
  },
  async listInvoices(tenantId, customerId) {
    calls.push(`invoices:${tenantId}:${customerId}`);
    return [];
  },
  async listSubscriptions(tenantId, customerId) {
    calls.push(`subscriptions:${tenantId}:${customerId}`);
    return [];
  },
  async listUsage(tenantId, customerId) {
    calls.push(`usage:${tenantId}:${customerId}`);
    return [];
  },
  async listPayments(tenantId, customerId) {
    calls.push(`payments:${tenantId}:${customerId}`);
    return [];
  },
  async listVouchers(tenantId, customerId) {
    calls.push(`vouchers:${tenantId}:${customerId}`);
    return [];
  },
  async findByAccountNumber() {
    return [];
  },
};

test("portal overview reads each resource only for the session tenant and customer", async () => {
  calls.length = 0;
  const overview = await loadPortalOverview({
    tenantId: "tenant-a",
    customerId: "customer-a",
    store,
  });

  assert.equal(overview?.customer.id, "customer-a");
  assert.equal(calls.length, 6);
  assert.ok(calls.every((call) => call.endsWith(":tenant-a:customer-a")));
});


test("a fully settled invoice does not turn its payment into false account credit", () => {
  const balance = computeBalance(
    [
      {
        id: "invoice-paid",
        number: "INV-PAID",
        status: "paid",
        issuedAt: new Date("2026-01-01T00:00:00Z"),
        dueAt: new Date("2026-01-31T00:00:00Z"),
        subtotalMinor: 10000n,
        vatMinor: 0n,
        totalMinor: 10000n,
        amountPaidMinor: 10000n,
        currency: "KES",
      },
    ],
    [
      {
        id: "payment-paid",
        amountMinor: 10000n,
        status: "success",
        createdAt: new Date("2026-01-02T00:00:00Z"),
        settledAt: new Date("2026-01-02T00:00:00Z"),
        mpesaReceiptNumber: "RCP-PAID",
      },
    ],
  );

  assert.deepEqual(balance, {
    dueMinor: 0n,
    creditMinor: 0n,
    paidMinor: 10000n,
  });
});

test("part-paid invoices retain only their unpaid account balance", () => {
  const balance = computeBalance(
    [
      {
        id: "invoice-part",
        number: "INV-PART",
        status: "open",
        issuedAt: new Date("2026-01-01T00:00:00Z"),
        dueAt: new Date("2026-01-31T00:00:00Z"),
        subtotalMinor: 10000n,
        vatMinor: 0n,
        totalMinor: 10000n,
        amountPaidMinor: 4000n,
        currency: "KES",
      },
    ],
    [
      {
        id: "payment-part",
        amountMinor: 4000n,
        status: "success",
        createdAt: new Date("2026-01-02T00:00:00Z"),
        settledAt: new Date("2026-01-02T00:00:00Z"),
        mpesaReceiptNumber: "RCP-PART",
      },
    ],
  );

  assert.deepEqual(balance, {
    dueMinor: 6000n,
    creditMinor: 0n,
    paidMinor: 4000n,
  });
});

test("portal balances and usage formatting use exact integer amounts", () => {
  const balance = computeBalance(
    [
      {
        id: "invoice-1",
        number: "INV-1",
        status: "open",
        issuedAt: new Date("2026-01-01T00:00:00Z"),
        dueAt: new Date("2026-01-31T00:00:00Z"),
        subtotalMinor: 10000n,
        vatMinor: 0n,
        totalMinor: 10000n,
        amountPaidMinor: 0n,
        currency: "KES",
      },
    ],
    [
      {
        id: "payment-1",
        amountMinor: 12000n,
        status: "settled",
        createdAt: new Date("2026-01-02T00:00:00Z"),
        settledAt: new Date("2026-01-02T00:00:00Z"),
        mpesaReceiptNumber: "RCP-1",
      },
    ],
  );

  assert.deepEqual(balance, {
    dueMinor: 0n,
    creditMinor: 2000n,
    paidMinor: 12000n,
  });
  assert.equal(formatBytes(1024n), "1.0 KB");
});
