import assert from "node:assert/strict";
import test from "node:test";

import { accountingSourceForSubscription } from "./access-policy";

const base = {
  requestedAuthority: "automatic" as const,
  accessType: "pppoe" as const,
  onlineTimeLimitSeconds: 0,
  radiusAvailable: true,
  assignedNasDeviceId: null,
};

test("automatic PPPoE uses central RADIUS when it is configured", () => {
  assert.equal(accountingSourceForSubscription(base), "radius");
});

test("automatic PPPoE falls back to RouterOS only when RADIUS is unavailable", () => {
  assert.equal(accountingSourceForSubscription({ ...base, radiusAvailable: false }), "routeros");
});

test("automatic HotSpot with an assigned NAS uses RouterOS-local accounting", () => {
  assert.equal(accountingSourceForSubscription({
    ...base,
    accessType: "hotspot",
    assignedNasDeviceId: "nas-1",
  }), "routeros");
});

test("automatic HotSpot with cumulative online-time limits uses RouterOS-local accounting", () => {
  assert.equal(accountingSourceForSubscription({
    ...base,
    accessType: "hotspot",
    onlineTimeLimitSeconds: 3600,
  }), "routeros");
});

test("explicit authority overrides automatic selection", () => {
  assert.equal(accountingSourceForSubscription({
    ...base,
    requestedAuthority: "router_local",
  }), "routeros");
  assert.equal(accountingSourceForSubscription({
    ...base,
    requestedAuthority: "freeradius",
    radiusAvailable: false,
  }), "radius");
});


test("the last successfully provisioned source survives global RADIUS availability changes", () => {
  assert.equal(accountingSourceForSubscription({
    ...base,
    radiusAvailable: true,
    resolvedAccountingSource: "routeros",
  }), "routeros");
  assert.equal(accountingSourceForSubscription({
    ...base,
    radiusAvailable: false,
    resolvedAccountingSource: "radius",
  }), "radius");
});


test("a requested authority change does not move accounting before successful provisioning", () => {
  assert.equal(accountingSourceForSubscription({
    ...base,
    requestedAuthority: "freeradius",
    resolvedAccountingSource: "routeros",
  }), "routeros");
});
