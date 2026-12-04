import assert from "node:assert/strict";
import test from "node:test";

import {
  platformUsernameFor,
  radiusUsernameFor,
  tenantPrefix,
} from "./username";

test("shared RADIUS usernames round-trip to the correct tenant account", () => {
  const tenantId = "tenant-alpha";
  const username = "acct0001";
  const stored = radiusUsernameFor(tenantId, username, true);

  assert.equal(stored, `${tenantPrefix(tenantId)}.${username}`);
  assert.equal(platformUsernameFor(tenantId, stored, true), username);
});

test("shared RADIUS accounting rows from another tenant are rejected", () => {
  const stored = radiusUsernameFor("tenant-alpha", "acct0001", true);

  assert.equal(platformUsernameFor("tenant-bravo", stored, true), null);
  assert.equal(platformUsernameFor("tenant-alpha", "acct0001", true), null);
});

test("tenant-owned RADIUS databases keep plain usernames", () => {
  assert.equal(radiusUsernameFor("tenant-alpha", "acct0001", false), "acct0001");
  assert.equal(platformUsernameFor("tenant-alpha", "acct0001", false), "acct0001");
});

import { hotspotPurchaseRadiusUsername } from "./username";

test("repeat hotspot purchases by one phone receive distinct stable RADIUS usernames", () => {
  const phone = "+254 712 345 678";
  const first = hotspotPurchaseRadiusUsername(
    phone,
    "11111111-1111-4111-8111-111111111111",
  );
  const second = hotspotPurchaseRadiusUsername(
    phone,
    "22222222-2222-4222-8222-222222222222",
  );

  assert.equal(first, "hs712345678-11111111111141118111111111111111");
  assert.equal(second, "hs712345678-22222222222242228222222222222222");
  assert.notEqual(first, second);
});
