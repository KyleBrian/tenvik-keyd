import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeHotspotGrant,
  encodeHotspotGrant,
  type HotspotGrant,
} from "./session";

process.env.APP_ENCRYPTION_KEY = "hotspot-session-test-key";

function grant(overrides: Partial<HotspotGrant> = {}): HotspotGrant {
  return {
    tenantId: "tenant-1",
    customerId: "customer-1",
    subscriptionId: "subscription-1",
    username: "hs123456789",
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

test("a signed hotspot grant round-trips with its tenant and subscription binding", () => {
  const original = grant();
  assert.deepEqual(decodeHotspotGrant(encodeHotspotGrant(original)), original);
});

test("a modified hotspot grant signature is rejected", () => {
  const encoded = encodeHotspotGrant(grant());
  const [payload, signature] = encoded.split(".");
  const tampered = `${payload}.${signature[0] === "a" ? "b" : "a"}${signature.slice(1)}`;
  assert.equal(decodeHotspotGrant(tampered), null);
});

test("expired hotspot grants are rejected", () => {
  const encoded = encodeHotspotGrant(grant({ expiresAt: Date.now() - 1 }));
  assert.equal(decodeHotspotGrant(encoded), null);
});

test("malformed and incomplete hotspot grants are rejected", () => {
  assert.equal(decodeHotspotGrant(undefined), null);
  assert.equal(decodeHotspotGrant("not-a-signed-grant"), null);
  const malformed = Buffer.from(JSON.stringify({ tenantId: "tenant-1" })).toString("base64url");
  assert.equal(decodeHotspotGrant(`${malformed}.${"x".repeat(43)}`), null);
});
