import assert from "node:assert/strict";
import test from "node:test";
import type { StkCallbackBody } from "./daraja";
import {
  handleStkCallback,
  type SettleDeps,
  type SettleIntent,
} from "./settle";

const intent: SettleIntent = {
  id: "intent-1",
  tenantId: "tenant-1",
  customerId: "customer-1",
  amountMinor: 15000n,
  phone: "254712345678",
  status: "pending",
  checkoutRequestId: "ws_CO_123",
};

function callback(input: {
  phone?: string | number;
  amount?: string | number;
} = {}): StkCallbackBody {
  return {
    stkCallback: {
      CheckoutRequestID: "ws_CO_123",
      ResultCode: 0,
      ResultDesc: "The service request is processed successfully.",
      CallbackMetadata: {
        Item: [
          { Name: "MpesaReceiptNumber", Value: "QGH123ABC" },
          { Name: "PhoneNumber", Value: input.phone ?? 254712345678 },
          { Name: "Amount", Value: input.amount ?? 150 },
        ],
      },
    },
  };
}

function dependencies() {
  const transitions: Array<{ from: string[]; to: string }> = [];
  const posted: bigint[] = [];
  let applied = 0;
  let released = 0;

  const deps: SettleDeps = {
    async recordEvent() {
      return true;
    },
    async transitionIntent(_id, from, to) {
      transitions.push({ from, to });
      return true;
    },
    async postLedgerEntry(value) {
      posted.push(value.amountMinor);
    },
    async applyPayment() {
      applied += 1;
    },
    async enqueue() {},
    async releaseService() {
      released += 1;
    },
  };

  return { deps, transitions, posted, get applied() { return applied; }, get released() { return released; } };
}

test("settles only when callback amount and phone match the intent", async () => {
  const state = dependencies();
  const result = await handleStkCallback(
    state.deps,
    callback(),
    async () => intent,
  );

  assert.equal(result.status, "settled");
  assert.deepEqual(state.transitions.map((item) => item.to), ["success"]);
  assert.deepEqual(state.posted, [15000n]);
  assert.equal(state.applied, 1);
  assert.equal(state.released, 1);
});

test("does not settle a success callback with a mismatched amount", async () => {
  const state = dependencies();
  const result = await handleStkCallback(
    state.deps,
    callback({ amount: 200 }),
    async () => intent,
  );

  assert.equal(result.status, "unknown");
  assert.match(result.reason, /amount does not match/);
  assert.deepEqual(state.transitions.map((item) => item.to), ["unknown"]);
  assert.deepEqual(state.posted, []);
  assert.equal(state.applied, 0);
  assert.equal(state.released, 0);
});

test("does not settle a success callback with a mismatched phone", async () => {
  const state = dependencies();
  const result = await handleStkCallback(
    state.deps,
    callback({ phone: 254722222222 }),
    async () => intent,
  );

  assert.equal(result.status, "unknown");
  assert.match(result.reason, /phone does not match/);
  assert.deepEqual(state.transitions.map((item) => item.to), ["unknown"]);
  assert.deepEqual(state.posted, []);
  assert.equal(state.applied, 0);
  assert.equal(state.released, 0);
});
