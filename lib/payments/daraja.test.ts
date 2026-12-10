import assert from "node:assert/strict";
import test from "node:test";
import {
  DarajaStkPushError,
  darajaTimestamp,
  stkPush,
  type DarajaCredentials,
} from "./daraja";

const credentials: DarajaCredentials = {
  consumerKey: "consumer-key",
  consumerSecret: "consumer-secret",
  shortCode: "123456",
  passkey: "passkey",
  env: "sandbox",
};

const request = {
  phone: "254712345678",
  amountMinor: 15000n,
  accountReference: "hs712345678",
  transactionDesc: "Hotspot package",
  callbackUrl: "https://example.test/api/payments/stk/callback",
};

async function withFetch(
  implementation: typeof fetch,
  run: () => Promise<void>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("the Daraja timestamp is Nairobi time, not the server clock", () => {
  // 06:30 UTC is 09:30 in Nairobi. Safaricom builds the same password from
  // its own clock, so a UTC stamp is three hours off and is rejected.
  assert.equal(
    darajaTimestamp(new Date("2026-12-10T06:30:00Z")),
    "20261210093000",
  );
  // The day rolls over at 21:00 UTC, not at midnight UTC.
  assert.equal(
    darajaTimestamp(new Date("2026-12-10T21:00:00Z")),
    "20261211000000",
  );
});

test("OAuth failure is a definitive rejection because no STK request was sent", async () => {
  await withFetch(async () => response({ error: "invalid client" }, 401), async () => {
    await assert.rejects(
      stkPush(credentials, request),
      (error: unknown) =>
        error instanceof DarajaStkPushError && error.outcome === "rejected",
    );
  });
});

test("a transport error during the STK request has an unknown outcome", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    if (calls === 1) return response({ access_token: "token" });
    throw new Error("socket timed out");
  }, async () => {
    await assert.rejects(
      stkPush(credentials, request),
      (error: unknown) =>
        error instanceof DarajaStkPushError && error.outcome === "unknown",
    );
  });
  assert.equal(calls, 2);
});

test("a Daraja server error is ambiguous rather than a definitive rejection", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    return calls === 1
      ? response({ access_token: "token" })
      : response({ errorMessage: "temporary failure" }, 503);
  }, async () => {
    await assert.rejects(
      stkPush(credentials, request),
      (error: unknown) =>
        error instanceof DarajaStkPushError && error.outcome === "unknown",
    );
  });
});

test("an explicit Daraja rejection is definitive", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    return calls === 1
      ? response({ access_token: "token" })
      : response({
          ResponseCode: "1",
          ResponseDescription: "Invalid account",
        });
  }, async () => {
    await assert.rejects(
      stkPush(credentials, request),
      (error: unknown) =>
        error instanceof DarajaStkPushError && error.outcome === "rejected",
    );
  });
});

test("an accepted response without a checkout id remains ambiguous", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    return calls === 1
      ? response({ access_token: "token" })
      : response({ ResponseCode: 0, ResponseDescription: "Accepted" });
  }, async () => {
    await assert.rejects(
      stkPush(credentials, request),
      (error: unknown) =>
        error instanceof DarajaStkPushError && error.outcome === "unknown",
    );
  });
});

test("a valid STK response returns both provider identifiers", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    return calls === 1
      ? response({ access_token: "token" })
      : response({
          ResponseCode: "0",
          CheckoutRequestID: "ws_CO_123",
          MerchantRequestID: "merchant_123",
        });
  }, async () => {
    assert.deepEqual(await stkPush(credentials, request), {
      checkoutRequestId: "ws_CO_123",
      merchantRequestId: "merchant_123",
    });
  });
});
