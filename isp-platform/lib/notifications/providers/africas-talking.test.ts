/**
 * The Africa's Talking provider.
 *
 * The provider is exercised through a fake transport, so the request the
 * platform would put on the wire is asserted without a network. The shape
 * of that request is the contract with the provider, and the contract was
 * read off the current official SDKs rather than written from memory — see
 * deliverable.md.
 */

import { describe, it, expect } from "vitest";
import {
  AfricasTalkingSender,
  NotificationProviderError,
  configFromEnv,
  createFetchTransport,
  toE164,
  type AfricasTalkingConfig,
  type HttpTransport,
  type TransportRequest,
  type TransportResponse,
} from "./africas-talking";

/**
 * A transport that records what it was asked to send and answers with a
 * canned response. There is no network in the test suite.
 */
function fakeTransport(response: TransportResponse): {
  transport: HttpTransport;
  requests: TransportRequest[];
} {
  const requests: TransportRequest[] = [];
  return {
    requests,
    transport: async (request) => {
      requests.push(request);
      return response;
    },
  };
}

const CONFIG: AfricasTalkingConfig = {
  apiKey: "test-api-key",
  username: "demoapp",
  senderId: "DEMO",
  waNumber: "+254700000000",
  environment: "production",
  timeoutMs: 5000,
};

const SMS_OK: TransportResponse = {
  status: 201,
  body: JSON.stringify({
    SMSMessageData: {
      Message: "Sent to 1/1 Total Cost: KES 0.8000",
      Recipients: [
        {
          number: "+254712345678",
          statusCode: 101,
          status: "Sent",
          cost: "KES 0.8000",
          messageId: "ATXid_abc123",
        },
      ],
    },
  }),
};

const WHATSAPP_OK: TransportResponse = {
  status: 200,
  body: JSON.stringify({
    status: "Success",
    messageId: "WAid_xyz789",
    phoneNumber: "+254712345678",
  }),
};

function sender(
  config: Partial<AfricasTalkingConfig> = {},
  response: TransportResponse = SMS_OK,
) {
  const fake = fakeTransport(response);
  const instance = new AfricasTalkingSender(
    { ...CONFIG, ...config },
    fake.transport,
  );
  return { instance, requests: fake.requests };
}

describe("SMS request", () => {
  it("posts form-encoded fields to the messaging endpoint", async () => {
    const { instance, requests } = sender();

    await instance.send({
      tenantId: "t1",
      kind: "dunning",
      channel: "sms",
      recipient: "0712345678",
      body: "Your invoice is overdue.",
    });

    expect(requests).toHaveLength(1);
    const request = requests[0]!;

    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://api.africastalking.com/version1/messaging");
    expect(request.headers["Content-Type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(request.headers["Accept"]).toBe("application/json");

    const form = new URLSearchParams(request.body);
    expect(form.get("username")).toBe("demoapp");
    expect(form.get("to")).toBe("+254712345678");
    expect(form.get("message")).toBe("Your invoice is overdue.");
    expect(form.get("bulkSMSMode")).toBe("1");
    expect(form.get("from")).toBe("DEMO");
  });

  it("sends the api key in the header and never in the body", async () => {
    const { instance, requests } = sender();

    await instance.send({
      tenantId: "t1",
      kind: "receipt",
      channel: "sms",
      recipient: "+254712345678",
      body: "Payment received.",
    });

    const request = requests[0]!;
    expect(request.headers["apiKey"]).toBe("test-api-key");
    expect(request.body).not.toContain("test-api-key");
  });

  it("omits the sender id when the operator has not been approved for one", async () => {
    const { instance, requests } = sender({ senderId: undefined });

    await instance.send({
      tenantId: "t1",
      kind: "receipt",
      channel: "sms",
      recipient: "+254712345678",
      body: "Payment received.",
    });

    const form = new URLSearchParams(requests[0]!.body);
    expect(form.has("from")).toBe(false);
  });

  it("uses the sandbox endpoint when the operator is in the sandbox", async () => {
    const { instance, requests } = sender({ environment: "sandbox" });

    await instance.send({
      tenantId: "t1",
      kind: "receipt",
      channel: "sms",
      recipient: "+254712345678",
      body: "Payment received.",
    });

    expect(requests[0]!.url).toBe(
      "https://api.sandbox.africastalking.com/version1/messaging",
    );
  });
});

describe("SMS response", () => {
  it("takes the provider's message id as the reference", async () => {
    const { instance } = sender();

    const result = await instance.send({
      tenantId: "t1",
      kind: "receipt",
      channel: "sms",
      recipient: "+254712345678",
      body: "Payment received.",
    });

    expect(result.providerRef).toBe("ATXid_abc123");
    expect(result.status).toBe("sent");
  });

  it("reports a message the provider queued as queued, not as sent", async () => {
    const { instance } = sender({
      /* the provider accepted it and will send it itself */
    }, {
      status: 201,
      body: JSON.stringify({
        SMSMessageData: {
          Recipients: [
            {
              number: "+254712345678",
              statusCode: 102,
              status: "Queued",
              messageId: "ATXid_queued",
            },
          ],
        },
      }),
    });

    const result = await instance.send({
      tenantId: "t1",
      kind: "receipt",
      channel: "sms",
      recipient: "+254712345678",
      body: "Payment received.",
    });

    expect(result.status).toBe("queued");
    expect(result.providerRef).toBe("ATXid_queued");
  });

  it("fails when the provider refuses the message for the handset", async () => {
    const { instance } = sender({}, {
      status: 201,
      body: JSON.stringify({
        SMSMessageData: {
          Recipients: [
            {
              number: "+254712345678",
              statusCode: 403,
              status: "InvalidPhoneNumber",
              messageId: "ATXid_bad",
            },
          ],
        },
      }),
    });

    await expect(
      instance.send({
        tenantId: "t1",
        kind: "dunning",
        channel: "sms",
        recipient: "+254712345678",
        body: "Your invoice is overdue.",
      }),
    ).rejects.toThrow(/InvalidPhoneNumber/);
  });

  it("fails when the provider rejects the request", async () => {
    const { instance } = sender({}, {
      status: 401,
      body: JSON.stringify({ errorMessage: "Invalid Authentication" }),
    });

    await expect(
      instance.send({
        tenantId: "t1",
        kind: "dunning",
        channel: "sms",
        recipient: "+254712345678",
        body: "Your invoice is overdue.",
      }),
    ).rejects.toThrow(/HTTP 401/);
  });

  it("never puts the api key in the error it reports", async () => {
    const { instance } = sender({}, {
      status: 401,
      body: JSON.stringify({ errorMessage: "Invalid Authentication" }),
    });

    let captured: unknown;
    try {
      await instance.send({
        tenantId: "t1",
        kind: "dunning",
        channel: "sms",
        recipient: "+254712345678",
        body: "Your invoice is overdue.",
      });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(NotificationProviderError);
    expect((captured as Error).message).not.toContain("test-api-key");
  });
});

describe("WhatsApp request", () => {
  it("posts JSON to the chat endpoint", async () => {
    const { instance, requests } = sender({}, WHATSAPP_OK);

    await instance.send({
      tenantId: "t1",
      kind: "dunning",
      channel: "whatsapp",
      recipient: "0712345678",
      body: "Your invoice is overdue.",
    });

    const request = requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toBe(
      "https://chat.africastalking.com/whatsapp/message/send",
    );
    expect(request.headers["Content-Type"]).toBe("application/json");
    expect(request.headers["apiKey"]).toBe("test-api-key");

    const payload = JSON.parse(request.body);
    expect(payload.username).toBe("demoapp");
    expect(payload.waNumber).toBe("+254700000000");
    expect(payload.phoneNumber).toBe("+254712345678");
    expect(payload.body).toEqual({ message: "Your invoice is overdue." });
  });

  it("takes the provider's message id as the reference", async () => {
    const { instance } = sender({}, WHATSAPP_OK);

    const result = await instance.send({
      tenantId: "t1",
      kind: "dunning",
      channel: "whatsapp",
      recipient: "+254712345678",
      body: "Your invoice is overdue.",
    });

    expect(result.providerRef).toBe("WAid_xyz789");
    expect(result.status).toBe("sent");
  });

  it("fails when the provider refuses the message", async () => {
    const { instance } = sender({}, {
      status: 400,
      body: JSON.stringify({
        status: "Failed",
        errorMessage: "Invalid waNumber",
      }),
    });

    await expect(
      instance.send({
        tenantId: "t1",
        kind: "dunning",
        channel: "whatsapp",
        recipient: "+254712345678",
        body: "Your invoice is overdue.",
      }),
    ).rejects.toThrow(/HTTP 400/);
  });

  it("fails when the operator has no WhatsApp number at all", async () => {
    const { instance, requests } = sender({ waNumber: undefined });

    await expect(
      instance.send({
        tenantId: "t1",
        kind: "dunning",
        channel: "whatsapp",
        recipient: "+254712345678",
        body: "Your invoice is overdue.",
      }),
    ).rejects.toThrow(/AFRICASTALKING_WA_NUMBER/);

    // Nothing was sent: a missing sender is a configuration fault, not a
    // message the provider can refuse.
    expect(requests).toHaveLength(0);
  });
});

describe("configuration", () => {
  it("reads the credentials from the environment", () => {
    const config = configFromEnv({
      AFRICASTALKING_API_KEY: "key-from-env",
      AFRICASTALKING_USERNAME: "app-from-env",
      AFRICASTALKING_SENDER_ID: "SENDER",
      AFRICASTALKING_WA_NUMBER: "+254700000001",
      AFRICASTALKING_ENVIRONMENT: "sandbox",
    });

    expect(config.apiKey).toBe("key-from-env");
    expect(config.username).toBe("app-from-env");
    expect(config.senderId).toBe("SENDER");
    expect(config.waNumber).toBe("+254700000001");
    expect(config.environment).toBe("sandbox");
  });

  it("refuses to run without credentials", () => {
    expect(() => configFromEnv({})).toThrow(/AFRICASTALKING_API_KEY/);
  });

  it("has a real transport that is not called by the tests", () => {
    // The transport is the only thing that touches the network, and it is
    // replaceable. This asserts the seam exists, not that it works.
    expect(typeof createFetchTransport()).toBe("function");
  });
});

describe("phone numbers", () => {
  it("normalises the shapes the platform stores to E.164", () => {
    expect(toE164("0712345678")).toBe("+254712345678");
    expect(toE164("254712345678")).toBe("+254712345678");
    expect(toE164("+254712345678")).toBe("+254712345678");
    expect(toE164("+254 712 345 678")).toBe("+254712345678");
    expect(toE164("712345678")).toBe("+254712345678");
    expect(toE164("00254712345678")).toBe("+254712345678");
  });

  it("passes an unknown shape through rather than guessing at it", () => {
    // A number the platform cannot place is the provider's problem to
    // report, not something to be guessed into a wrong recipient.
    expect(toE164("12345")).toBe("+12345");
  });
});
