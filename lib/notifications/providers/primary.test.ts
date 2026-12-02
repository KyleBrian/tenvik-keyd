import assert from "node:assert/strict";
import test from "node:test";
import { createPrimaryNotificationSender } from "./primary";

test("SMS provider configuration is checked during preparation", () => {
  const sender = createPrimaryNotificationSender({ env: { NODE_ENV: "test" } });

  assert.throws(
    () => sender.prepare?.({
      tenantId: "tenant-1",
      kind: "invoice_notice",
      channel: "sms",
      recipient: "0712345678",
      body: "Your invoice is ready",
    }),
    /MOBILESASA_API_TOKEN/,
  );
});

test("portal OTP preparation requires its own duplicate-enabled sender", () => {
  const sender = createPrimaryNotificationSender({
    env: {
      NODE_ENV: "test",
      MOBILESASA_API_TOKEN: "mbs_test_token",
      MOBILESASA_SENDER_ID: "MOBILESASA",
    },
  });

  assert.throws(
    () => sender.prepare?.({
      tenantId: "tenant-1",
      kind: "portal_otp",
      channel: "sms",
      recipient: "0712345678",
      body: "Your verification code is 123456",
    }),
    /MOBILESASA_OTP_SENDER_ID/,
  );
});

test("WhatsApp preparation does not require Mobile Sasa credentials", () => {
  const sender = createPrimaryNotificationSender({
    env: {
      NODE_ENV: "test",
      AFRICASTALKING_API_KEY: "test-key",
      AFRICASTALKING_USERNAME: "sandbox",
      AFRICASTALKING_ENVIRONMENT: "sandbox",
    },
  });

  assert.doesNotThrow(() => sender.prepare?.({
    tenantId: "tenant-1",
    kind: "invoice_notice",
    channel: "whatsapp",
    recipient: "0712345678",
    body: "Your invoice is ready",
  }));
});
