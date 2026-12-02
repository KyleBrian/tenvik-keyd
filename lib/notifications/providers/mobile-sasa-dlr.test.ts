import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  mobileSasaDeliveryDate,
  parseMobileSasaDlr,
  splitMobileSasaTrackingId,
  verifyMobileSasaSignature,
} from "./mobile-sasa-dlr";

const secret = "test-webhook-secret";
const body = JSON.stringify({
  trackingId: "11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222",
  status: "Delivered",
});

function signature(rawBody: string, timestamp: number): string {
  const digest = createHmac("sha256", secret)
    .update(timestamp + "." + rawBody, "utf8")
    .digest("hex");
  return `t=${timestamp},v1=${digest}`;
}

test("accepts a valid Mobile Sasa HMAC signature", () => {
  const now = 1_800_000_000_000;
  assert.equal(
    verifyMobileSasaSignature(body, signature(body, now / 1000), secret, now),
    true,
  );
});

test("rejects a changed body, stale timestamp, and malformed signature", () => {
  const now = 1_800_000_000_000;
  const valid = signature(body, now / 1000);
  assert.equal(verifyMobileSasaSignature(body + " ", valid, secret, now), false);
  assert.equal(verifyMobileSasaSignature(body, signature(body, now / 1000 - 301), secret, now), false);
  assert.equal(verifyMobileSasaSignature(body, "t=bad,v1=nope", secret, now), false);
});

test("parses current and legacy Mobile Sasa delivery reports", () => {
  assert.equal(parseMobileSasaDlr(JSON.parse(body))?.status, "Delivered");
  assert.equal(
    parseMobileSasaDlr({
      trackingId: "tracking-id",
      deliveryStatus: "AbsentSubscriber",
    })?.status,
    "Unreachable",
  );
  assert.equal(parseMobileSasaDlr({ status: "Sent" }), null);
});

test("splits only tenant-prefixed UUID tracking IDs", () => {
  assert.deepEqual(
    splitMobileSasaTrackingId(
      "11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222",
    ),
    {
      tenantId: "11111111-1111-4111-8111-111111111111",
      notificationId: "22222222-2222-4222-8222-222222222222",
    },
  );
  assert.equal(splitMobileSasaTrackingId("not-a-tenant:some-id"), null);
});

test("interprets provider delivery timestamps as Nairobi time", () => {
  const date = mobileSasaDeliveryDate("2026-12-03 12:00:00");
  assert.equal(date.toISOString(), "2026-12-03T09:00:00.000Z");
});
