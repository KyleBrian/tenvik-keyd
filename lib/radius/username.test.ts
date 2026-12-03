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
