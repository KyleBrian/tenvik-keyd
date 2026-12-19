import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCoaThrottle,
  coaRestoreFromPlan,
  coaSessionId,
  coaThrottleFromDecision,
  sessionsNeedingCoa,
  evaluateFup,
  isUsageMeasurementFresh,
  shouldPauseFairUseEnforcement,
  throttleKbpsFor,
  throttleRatesFor,
  resolveFairUsePolicy,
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
  assert.equal(shouldPauseFairUseEnforcement({
    hasLiveSession: true,
    measured: true,
    measurementFresh: true,
    measurementComplete: false,
  }), true);
});

test("a disconnected subscriber is not held by stale-session enforcement", () => {
  assert.equal(shouldPauseFairUseEnforcement({
    hasLiveSession: false,
    measured: false,
    measurementFresh: false,
  }), false);
});


test("a disconnected subscriber can still have stale enforcement cleaned up", () => {
  assert.equal(shouldPauseFairUseEnforcement({
    hasLiveSession: false,
    measured: false,
    measurementFresh: true,
    measurementComplete: false,
  }), false);
});

test("live usage measurement requires a recent sample and healthy router polling", () => {
  const now = new Date("2026-12-03T10:00:00.000Z");
  const recent = new Date("2026-12-03T09:50:00.000Z");
  const stale = new Date("2026-12-03T09:00:00.000Z");

  assert.equal(isUsageMeasurementFresh({
    hasLiveSession: true, latestSampleAt: recent, now, maxAgeMs: 45 * 60_000,
    routerPollsHealthy: true,
  }), true);
  assert.equal(isUsageMeasurementFresh({
    hasLiveSession: true, latestSampleAt: recent, now, maxAgeMs: 45 * 60_000,
    routerPollsHealthy: false,
  }), false);
  assert.equal(isUsageMeasurementFresh({
    hasLiveSession: true, latestSampleAt: stale, now, maxAgeMs: 45 * 60_000,
    routerPollsHealthy: true,
  }), false);
  assert.equal(isUsageMeasurementFresh({
    hasLiveSession: true, latestSampleAt: null, now, maxAgeMs: 45 * 60_000,
    routerPollsHealthy: true,
  }), false);
  assert.equal(isUsageMeasurementFresh({
    hasLiveSession: false, latestSampleAt: null, now, maxAgeMs: 45 * 60_000,
    routerPollsHealthy: false,
  }), true);
});


test("MikroTik CoA restoration normalizes the session id and excludes Access-Accept-only quota attributes", () => {
  const restore = coaRestoreFromPlan({
    username: "subscriber-1",
    sessionId: "0xABCD1234",
    vendor: "mikrotik",
    planAttributes: [
      { attribute: "Mikrotik-Group", value: "home" },
      { attribute: "Mikrotik-Rate-Limit", value: "10M/20M" },
      { attribute: "Port-Limit", value: "2" },
      { attribute: "Mikrotik-Total-Limit", value: "4294967295" },
      { attribute: "Mikrotik-Total-Limit-Gigawords", value: "1" },
    ],
  });

  assert.ok(restore);
  assert.equal(restore.sessionId, "abcd1234");
  assert.deepEqual(restore.attributes, [
    { attribute: "Acct-Session-Id", value: "abcd1234" },
    { attribute: "Mikrotik-Group", value: "home" },
    { attribute: "Mikrotik-Rate-Limit", value: "10M/20M" },
    { attribute: "Port-Limit", value: "2" },
  ]);
});

test("non-MikroTik CoA session identifiers are preserved as opaque values", () => {
  assert.equal(coaSessionId("0xABCD-Session", "cisco"), "0xABCD-Session");
});

test("new RADIUS sessions receive CoA even when subscription attributes were already applied", () => {
  const appliedAt = new Date("2026-12-04T12:00:00.000Z");
  const sessions = [
    { sessionId: "old-1", startTime: new Date("2026-12-04T11:00:00.000Z") },
    { sessionId: "same-time", startTime: appliedAt },
    { sessionId: "new-1", startTime: new Date("2026-12-04T12:01:00.000Z") },
  ];

  assert.deepEqual(
    sessionsNeedingCoa(sessions, { alreadyApplied: true, appliedAt }).map((s) => s.sessionId),
    ["same-time", "new-1"],
  );
  assert.deepEqual(
    sessionsNeedingCoa(sessions, { alreadyApplied: false, appliedAt }).map((s) => s.sessionId),
    ["old-1", "same-time", "new-1"],
  );
});


test("fair-use throttle rates are calculated independently and never exceed the purchased rates", () => {
  assert.deepEqual(throttleRatesFor({
    downloadKbps: 10_000,
    uploadKbps: 1_000,
    fairUseThrottleKbps: null,
  }), { downloadKbps: 2_500, uploadKbps: 250 });

  assert.deepEqual(throttleRatesFor({
    downloadKbps: 1_000,
    uploadKbps: 256,
    fairUseThrottleKbps: 700,
  }, 1_200), { downloadKbps: 700, uploadKbps: 256 });
});

test("the minimum fair-use floor never raises a low-speed plan", () => {
  assert.deepEqual(throttleRatesFor({
    downloadKbps: 32,
    uploadKbps: 16,
    fairUseThrottleKbps: null,
  }), { downloadKbps: 32, uploadKbps: 16 });
});


test("fair-use decisions preserve asymmetric upload and download rates", () => {
  const decision = evaluateFup({
    usedBytes: 11n,
    capBytes: 10n,
    throttleKbps: 2_500,
    throttleDownloadKbps: 2_500,
    throttleUploadKbps: 250,
    vendor: "mikrotik",
    fairUseEnabled: true,
    fairUseAction: "throttle",
  });
  assert.equal(decision.action, "throttle");
  assert.equal(decision.throttleDownloadKbps, 2_500);
  assert.equal(decision.throttleUploadKbps, 250);
  assert.match(decision.reason, /2500 kbps down \/ 250 kbps up/);
});


test("fair-use refuses to apply a zero-rate direction from an invalid legacy plan", () => {
  const decision = evaluateFup({
    usedBytes: 11n,
    capBytes: 10n,
    throttleKbps: 250,
    throttleDownloadKbps: 250,
    throttleUploadKbps: 0,
    fairUseEnabled: true,
    fairUseAction: "throttle",
  });
  assert.equal(decision.action, "none");
  assert.match(decision.reason, /does not have valid positive upload and download rates/);
  assert.deepEqual(decision.attributes, []);
});

test("tenant fair-use policy overrides package enforcement without changing package allowances", () => {
  const legacyPlan = {
    fairUseEnabled: false,
    fairUseAccess: "pppoe",
    fairUseAction: "monitor_only",
    fairUseThrottleKbps: 700,
  };
  const tenantPolicy = {
    configured: true,
    enabled: true,
    access: "both",
    action: "throttle",
    throttleKbps: 300,
  };

  assert.deepEqual(resolveFairUsePolicy(legacyPlan, tenantPolicy), {
    enabled: true,
    access: "both",
    action: "throttle",
    throttleKbps: 300,
  });
});

test("tenant fair-use defaults do not silently overwrite legacy package policy", () => {
  assert.deepEqual(resolveFairUsePolicy({
    fairUseEnabled: false,
    fairUseAccess: "hotspot",
    fairUseAction: "monitor_only",
    fairUseThrottleKbps: 512,
  }, {
    configured: false,
    enabled: true,
    access: "both",
    action: "throttle",
    throttleKbps: null,
  }), {
    enabled: false,
    access: "hotspot",
    action: "monitor_only",
    throttleKbps: 512,
  });
});
