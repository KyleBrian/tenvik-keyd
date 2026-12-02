import assert from "node:assert/strict";
import test from "node:test";
import { MobileSasaError, MobileSasaSender } from "./mobile-sasa";
import type { NotificationRequest } from "../types";

const request: NotificationRequest = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  kind: "invoice_notice",
  channel: "sms",
  recipient: "0712345678",
  body: "Your invoice is ready",
  trackingId: "22222222-2222-4222-8222-222222222222",
};
const config = { token: "mbs_test_token", senderId: "TENVIK", timeoutMs: 1000 };

test("duplicate-blocked response is quarantined as an ambiguous prior send", async () => {
  const sender = new MobileSasaSender(config, async () => ({
    status: 409,
    body: JSON.stringify({ status: false, responseCode: "0409", message: "Duplicate blocked" }),
  }));
  await assert.rejects(sender.send(request), (error: unknown) =>
    error instanceof MobileSasaError && error.deliveryOutcomeUnknown === true,
  );
});

test("provider 5xx response is not blindly retried", async () => {
  const sender = new MobileSasaSender(config, async () => ({
    status: 503,
    body: JSON.stringify({ status: false, message: "Temporarily unavailable" }),
  }));
  await assert.rejects(sender.send(request), (error: unknown) =>
    error instanceof MobileSasaError && error.deliveryOutcomeUnknown === true,
  );
});
