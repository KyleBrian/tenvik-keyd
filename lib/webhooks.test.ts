/**
 * The parts of webhook delivery that do not need a socket.
 *
 * THE SIGNATURE IS THE CONTRACT
 *
 * Everything else in this feature can be wrong and be fixed quietly. The
 * signature cannot: a receiver computes it themselves, and if our string and
 * their string differ by a byte, every delivery is rejected as forged and the
 * integration is dead. So the exact signed material is pinned here, including
 * the timestamp prefix — which is what makes a replay useless.
 *
 * THE URL CHECK IS A DATA-PROTECTION DECISION
 *
 * A webhook body carries invoice numbers, amounts and customer names. Over
 * plain http that is published to every hop, not delivered. Only https, with
 * loopback as the one exception, because a development machine cannot easily
 * hold a certificate and blocking it would make the feature untestable.
 */
import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import {
  signWebhook,
  verifyWebhookSignature,
  isAllowedWebhookUrl,
  endpointWants,
  MAX_ATTEMPTS,
} from "./webhooks";

const SECRET = "whsec_0123456789abcdef0123456789abcdef";
const BODY = JSON.stringify({ event: "invoice.paid", totalMinor: "3400000" });

describe("signing a delivery", () => {
  it("signs `<timestamp>.<body>`, which is what a receiver computes", () => {
    const timestamp = 1731249600;
    const expected = createHmac("sha256", SECRET)
      .update(`${timestamp}.${BODY}`, "utf8")
      .digest("hex");

    expect(signWebhook(SECRET, timestamp, BODY)).toBe(`t=${timestamp},v1=${expected}`);
  });

  it("puts the timestamp inside the signed material, so a replay fails", () => {
    const a = signWebhook(SECRET, 1731249600, BODY);
    const b = signWebhook(SECRET, 1731249601, BODY);
    expect(a).not.toBe(b);

    // Changing the clock on the way out must not produce a header a receiver
    // accepts for the original timestamp.
    const restamped = a.replace("t=1731249600", "t=1731249601");
    expect(verifyWebhookSignature(SECRET, restamped, BODY)).toBe(false);
  });

  it("changes if the body changes by one byte", () => {
    const timestamp = 1731249600;
    const tampered = BODY.replace("3400000", "3400001");
    expect(signWebhook(SECRET, timestamp, BODY)).not.toBe(
      signWebhook(SECRET, timestamp, tampered),
    );
  });

  it("changes if the secret changes", () => {
    expect(signWebhook(SECRET, 1731249600, BODY)).not.toBe(
      signWebhook("whsec_another", 1731249600, BODY),
    );
  });
});

describe("verifying a delivery, the way a receiver does", () => {
  const header = signWebhook(SECRET, 1731249600, BODY);

  it("accepts the header the platform produced", () => {
    expect(verifyWebhookSignature(SECRET, header, BODY)).toBe(true);
  });

  it("accepts the parts in either order and either position", () => {
    const [timestamp, signature] = header.split(",");
    expect(verifyWebhookSignature(SECRET, `${signature},${timestamp}`, BODY)).toBe(true);
  });

  it("refuses a body that was altered in transit", () => {
    expect(verifyWebhookSignature(SECRET, header, `${BODY} `)).toBe(false);
  });

  it("refuses a header that is not a signature at all", () => {
    expect(verifyWebhookSignature(SECRET, "", BODY)).toBe(false);
    expect(verifyWebhookSignature(SECRET, "v1=deadbeef", BODY)).toBe(false);
    expect(verifyWebhookSignature(SECRET, "t=1731249600", BODY)).toBe(false);
  });
});

describe("which URLs an endpoint may point at", () => {
  it("allows https anywhere", () => {
    expect(isAllowedWebhookUrl("https://example.co.ke/hooks/tenvik")).toBe(true);
    expect(isAllowedWebhookUrl("https://127.0.0.1:8443/hook")).toBe(true);
  });

  it("allows http only on loopback", () => {
    expect(isAllowedWebhookUrl("http://127.0.0.1:4000/hook")).toBe(true);
    expect(isAllowedWebhookUrl("http://localhost:4000/hook")).toBe(true);
    // The important one: a real host over plain http is refused, because the
    // body carries customer and invoice data.
    expect(isAllowedWebhookUrl("http://example.co.ke/hook")).toBe(false);
  });

  it("refuses anything that is not a URL, and any other scheme", () => {
    expect(isAllowedWebhookUrl("")).toBe(false);
    expect(isAllowedWebhookUrl("not a url")).toBe(false);
    expect(isAllowedWebhookUrl("ftp://example.co.ke/hook")).toBe(false);
    expect(isAllowedWebhookUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedWebhookUrl("file:///etc/passwd")).toBe(false);
  });
});

describe("which events an endpoint receives", () => {
  it("matches the named event", () => {
    expect(endpointWants(["invoice.paid"], "invoice.paid")).toBe(true);
    expect(endpointWants(["invoice.paid"], "payment.received")).toBe(false);
  });

  it("treats * as everything", () => {
    expect(endpointWants(["*"], "invoice.paid")).toBe(true);
    expect(endpointWants(["*"], "subscriber.created")).toBe(true);
  });

  it("does not match a prefix", () => {
    expect(endpointWants(["invoice"], "invoice.paid")).toBe(false);
    expect(endpointWants(["invoice.paid.extra"], "invoice.paid")).toBe(false);
  });

  it("has a retry cap that matches the job runner's", () => {
    // The runner gives up after five attempts (app/api/jobs/run/route.ts).
    // If these two numbers drift, the delivery row and the queue disagree
    // about whether the event is still alive.
    expect(MAX_ATTEMPTS).toBe(5);
  });
});
