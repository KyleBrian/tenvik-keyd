import assert from "node:assert/strict";
import test from "node:test";
import {
  MobileSasaError,
  MobileSasaSender,
  mobileSasaConfigFromEnv,
  type MobileSasaTransportRequest,
} from "./mobile-sasa";
import type { NotificationRequest } from "../types";

const config = {
  token: "mbs_test_token",
  senderId: "TENVIK",
  otpSenderId: "TENVIKOTP",
  timeoutMs: 1_000,
};

function request(overrides: Partial<NotificationRequest> = {}): NotificationRequest {
  return {
    tenantId: "tenant-1",
    kind: "portal_otp",
    channel: "sms",
    recipient: "0712345678",
    body: "Your Tenvik code is 1234",
    trackingId: "notification-123",
    ...overrides,
  };
}

test("Mobile Sasa sends v2 SMS with bearer auth, E.164 phone and stable tracking ID", async () => {
  let captured: MobileSasaTransportRequest | undefined;
  const sender = new MobileSasaSender(config, async (input) => {
    captured = input;
    return {
      status: 200,
      body: JSON.stringify({
        status: true,
        responseCode: "0200",
        message: "Accepted",
        messageId: "provider-message-1",
        cost: 1,
      }),
    };
  });

  const result = await sender.send(request());

  assert.equal(captured?.url, "https://api.mobilesasa.com/v2/send/message");
  assert.equal(captured?.headers.Authorization, "Bearer mbs_test_token");
  assert.equal(captured?.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(captured?.body ?? "{}"), {
    senderID: "TENVIKOTP",
    phone: "254712345678",
    message: "Your Tenvik code is 1234",
    trackingId: "tenant-1:notification-123",
  });
  assert.deepEqual(result, {
    providerRef: "provider-message-1",
    status: "queued",
  });
});

test("non-OTP notifications use the general sender ID", async () => {
  let payload: Record<string, unknown> | undefined;
  const sender = new MobileSasaSender(config, async (input) => {
    payload = JSON.parse(input.body) as Record<string, unknown>;
    return {
      status: 200,
      body: JSON.stringify({
        status: true,
        responseCode: "0200",
        messageId: "provider-message-general",
      }),
    };
  });

  await sender.send(request({ kind: "invoice_notice" }));
  assert.equal(payload?.senderID, "TENVIK");
});

test("portal OTPs fail closed until a dedicated sender is configured", async () => {
  const sender = new MobileSasaSender(
    { token: config.token, senderId: config.senderId, timeoutMs: config.timeoutMs },
    async () => {
      throw new Error("transport should not be called");
    },
  );

  await assert.rejects(
    sender.send(request()),
    /MOBILESASA_OTP_SENDER_ID/,
  );
});

test("Mobile Sasa accepts Kenyan numbers in international format", async () => {
  let payload: Record<string, unknown> | undefined;
  const sender = new MobileSasaSender(config, async (input) => {
    payload = JSON.parse(input.body) as Record<string, unknown>;
    return {
      status: 200,
      body: JSON.stringify({
        status: true,
        responseCode: "0200",
        messageId: "provider-message-2",
      }),
    };
  });

  await sender.send(request({ recipient: "+254 712 345 678" }));
  assert.equal(payload?.phone, "254712345678");
});

test("Mobile Sasa treats a provider rejection as a failed send", async () => {
  const sender = new MobileSasaSender(config, async () => ({
    status: 200,
    body: JSON.stringify({
      status: false,
      responseCode: "0402",
      message: "Insufficient balance",
    }),
  }));

  await assert.rejects(
    sender.send(request()),
    (error: unknown) =>
      error instanceof MobileSasaError &&
      error.code === "0402" &&
      error.message.includes("Insufficient balance"),
  );
});

test("Mobile Sasa refuses to send WhatsApp through the SMS adapter", async () => {
  const sender = new MobileSasaSender(config, async () => {
    throw new Error("transport should not be called");
  });

  await assert.rejects(
    sender.send(request({ channel: "whatsapp" })),
    /cannot send channel "whatsapp"/,
  );
});

test("Mobile Sasa configuration requires token and approved sender ID", () => {
  assert.throws(
    () => mobileSasaConfigFromEnv({ MOBILESASA_SENDER_ID: "TENVIK" }),
    /MOBILESASA_API_TOKEN/,
  );
  assert.throws(
    () => mobileSasaConfigFromEnv({ MOBILESASA_API_TOKEN: "mbs_test_token" }),
    /MOBILESASA_SENDER_ID/,
  );
  assert.equal(
    mobileSasaConfigFromEnv({
      MOBILESASA_API_TOKEN: "mbs_test_token",
      MOBILESASA_SENDER_ID: "TENVIK",
    }).senderId,
    "TENVIK",
  );
});
