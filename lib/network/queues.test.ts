import assert from "node:assert/strict";
import test from "node:test";

import { hasActiveFastTrackRule, maxLimitString, queueNameFor } from "./queues";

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


test("FastTrack detection ignores disabled rules and detects active bypass rules", () => {
  assert.equal(
    hasActiveFastTrackRule([
      { action: "fasttrack-connection", disabled: "true" },
      { action: "accept", disabled: "false" },
    ]),
    false,
  );
  assert.equal(
    hasActiveFastTrackRule([
      { action: "fasttrack-connection", disabled: "false" },
    ]),
    true,
  );
});
