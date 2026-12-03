import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCoaThrottle,
  coaThrottleFromDecision,
  evaluateFup,
  shouldPauseFairUseEnforcement,
  throttleKbpsFor,
} from "./fup";

const base = {
  usedBytes: 11n,
  capBytes: 10n,
  throttleKbps: 256,
  accessType: "pppoe",
};

test("package policy throttles only when usage is strictly over the cap", () => {
  const atCap = evaluateFup({ ...base, usedBytes: 10n });
  assert.equal(atCap.exceeded, false);
  assert.equal(atCap.action, "none");

  const over = evaluateFup({ ...base, fairUseEnabled: true, fairUseAccess: "both" });
  assert.equal(over.exceeded, true);
  assert.equal(over.action, "throttle");
  assert.ok(over.attributes.length > 0);
});

test("disabled package policy records overage without changing service", () => {
  const decision = evaluateFup({ ...base, fairUseEnabled: false });
  assert.equal(decision.exceeded, true);
  assert.equal(decision.action, "none");
  assert.equal(decision.attributes.length, 0);
});

test("package access scope excludes the other access type", () => {
  const decision = evaluateFup({
    ...base,
    accessType: "pppoe",
    fairUseEnabled: true,
    fairUseAccess: "hotspot",
  });
  assert.equal(decision.exceeded, true);
  assert.equal(decision.action, "none");
  assert.match(decision.reason, /does not apply fair use/);
});

test("monitor-only policy does not generate enforcement attributes", () => {
  const decision = evaluateFup({
    ...base,
    fairUseEnabled: true,
    fairUseAccess: "both",
    fairUseAction: "monitor_only",
  });
  assert.equal(decision.exceeded, true);
  assert.equal(decision.action, "monitor_only");
  assert.deepEqual(decision.attributes, []);
});

test("package throttle speed takes precedence over the legacy deployment override", () => {
  assert.equal(
    throttleKbpsFor({ downloadKbps: 10_000, fairUseThrottleKbps: 700 }, 1200),
    700,
  );
});


test("monitor-only decisions never produce a CoA packet", () => {
  const decision = evaluateFup({
    ...base,
    fairUseEnabled: true,
    fairUseAccess: "both",
    fairUseAction: "monitor_only",
  });
  assert.equal(buildCoaThrottle({
    username: "subscriber-1",
    sessionId: "session-1",
    usedBytes: 11n,
    capBytes: 10n,
    throttleKbps: 256,
    fairUseEnabled: true,
    fairUseAccess: "both",
    fairUseAction: "monitor_only",
  }), null);
  assert.equal(coaThrottleFromDecision({
    username: "subscriber-1",
    sessionId: "session-1",
    decision,
  }), null);
});


test("live sessions fail closed when usage is unmeasured or stale", () => {
  assert.equal(shouldPauseFairUseEnforcement({
    hasLiveSession: true,
    measured: false,
    measurementFresh: true,
  }), true);
  assert.equal(shouldPauseFairUseEnforcement({
    hasLiveSession: true,
    measured: true,
    measurementFresh: false,
  }), true);
  assert.equal(shouldPauseFairUseEnforcement({
    hasLiveSession: true,
    measured: true,
    measurementFresh: true,
  }), false);
});

test("a disconnected subscriber is not held by stale-session enforcement", () => {
  assert.equal(shouldPauseFairUseEnforcement({
    hasLiveSession: false,
    measured: false,
    measurementFresh: false,
  }), false);
});
