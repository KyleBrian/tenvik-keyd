import assert from "node:assert/strict";
import test from "node:test";

import { maxLimitString, queueNameFor } from "./queues";

test("managed fair-use queue names are stable and tenant-scoped", () => {
  const first = queueNameFor("fup-acct0001", "tenant-a");
  assert.equal(first, queueNameFor("fup-acct0001", "tenant-a"));
  assert.notEqual(first, queueNameFor("fup-acct0001", "tenant-b"));
  assert.ok(first.startsWith("tenvik-"));
  assert.ok(first.length <= 48);
});

test("simple queue rate limit keeps upload before download", () => {
  assert.equal(maxLimitString(2000, 512), "512k/2M");
});
