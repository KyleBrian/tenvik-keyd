import test from "node:test";
import assert from "node:assert/strict";
import { signWebhook, verifyWebhookSignature, isAllowedWebhookUrl } from "./webhooks";

test("webhook signatures verify the exact raw body within the freshness window", () => {
  const secret = "whsec_test-secret";
  const body = JSON.stringify({ event: "payment.received", amount: 1250 });
  const now = 1800000000;
  const header = signWebhook(secret, now, body);
  assert.equal(verifyWebhookSignature(secret, header, body, now), true);
  assert.equal(verifyWebhookSignature(secret, header, body + " ", now), false);
  assert.equal(verifyWebhookSignature(secret, header, body, now + 301), false);
  assert.equal(verifyWebhookSignature(secret, header, body, now - 301), false);
});

test("webhook signature parser rejects malformed and duplicate fields", () => {
  const secret = "whsec_test-secret";
  const body = "{}";
  const now = 1800000000;
  const valid = signWebhook(secret, now, body);
  const digest = valid.split(",")[1].slice(3);
  assert.equal(verifyWebhookSignature(secret, "v1=" + digest + ",t=" + now, body, now), true);
  assert.equal(verifyWebhookSignature(secret, "t=" + now + ",t=" + now + ",v1=" + digest, body, now), false);
  assert.equal(verifyWebhookSignature(secret, "t=" + now + ",v1=xyz", body, now), false);
  assert.equal(verifyWebhookSignature(secret, "t=999999999999999999999,v1=" + digest, body, now), false);
});

test("webhook destinations require HTTPS outside local development", () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.equal(isAllowedWebhookUrl("https://hooks.example.com/events"), true);
    assert.equal(isAllowedWebhookUrl("http://hooks.example.com/events"), false);
    assert.equal(isAllowedWebhookUrl("https://user:pass@hooks.example.com/events"), false);
    assert.equal(isAllowedWebhookUrl("https://hooks.example.com/events#fragment"), false);
    assert.equal(isAllowedWebhookUrl("file:///etc/passwd"), false);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});
