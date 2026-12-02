import assert from "node:assert/strict";
import test from "node:test";
import { MobileSasaError, MobileSasaSender, mobileSasaConfigFromEnv } from "./mobile-sasa";
import type { NotificationRequest } from "../types";

const request: NotificationRequest = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  kind: "invoice_notice",
  channel: "sms",
  recipient: "0712345678",
  body: "Your invoice is ready",
};

const config = { token: "mbs_test_token", senderId: "TENVIK", timeoutMs: 1000 };

test("ambiguous transport failures are marked unsafe to retry", async () => {
  const sender = new MobileSasaSender(config, async () => {
    throw new Error("connection timeout");
  });
  await assert.rejects(sender.send(request), (error: unknown) =>
    error instanceof MobileSasaError && error.deliveryOutcomeUnknown === true,
  );
});

test("DLR callback URL derives from APP_BASE_URL", () => {
  const result = mobileSasaConfigFromEnv({
    MOBILESASA_API_TOKEN: "mbs_test_token",
    MOBILESASA_SENDER_ID: "TENVIK",
    APP_BASE_URL: "https://tenvik.example/",
  });
  assert.equal(result.callbackUrl, "https://tenvik.example/api/webhooks/mobilesasa/dlr");
});

test("production preparation requires a public DLR callback URL", () => {
  const productionConfig = mobileSasaConfigFromEnv({
    NODE_ENV: "production",
    MOBILESASA_API_TOKEN: "mbs_test_token",
    MOBILESASA_SENDER_ID: "TENVIK",
  });
  const sender = new MobileSasaSender(productionConfig);
  assert.throws(
    () => sender.prepare(request),
    /MOBILESASA_DLR_CALLBACK_URL/,
  );
});

test("production preparation rejects an internal HTTP callback URL", () => {
  const productionConfig = mobileSasaConfigFromEnv({
    NODE_ENV: "production",
    MOBILESASA_API_TOKEN: "mbs_test_token",
    MOBILESASA_SENDER_ID: "TENVIK",
    APP_URL: "http://tenvik-web:3000",
  });
  const sender = new MobileSasaSender(productionConfig);
  assert.throws(
    () => sender.prepare(request),
    /public HTTPS/,
  );
});
