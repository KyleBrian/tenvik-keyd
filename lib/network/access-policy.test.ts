import assert from "node:assert/strict";
import test from "node:test";
import { resolveAccessPolicy, type AccessPolicyInput } from "./access-policy";

const nas = [
  { id: "router-a", siteId: "site-a", vendor: "mikrotik", isActive: true },
  { id: "router-b", siteId: "site-b", vendor: "mikrotik", isActive: true },
];

function resolve(overrides: Partial<AccessPolicyInput> = {}) {
  return resolveAccessPolicy({
    requestedAuthority: "automatic",
    accessType: "pppoe",
    onlineTimeLimitSeconds: 0,
    radiusAvailable: true,
    assignedNasDeviceId: null,
    siteId: null,
    nasDevices: nas,
    ...overrides,
  });
}

test("automatic PPPoE selects configured FreeRADIUS when one NAS is unambiguous", () => {
  const result = resolve({ siteId: "site-a" });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.authority, "freeradius");
    assert.equal(result.accountingSource, "radius");
    assert.equal(result.nasDeviceId, "router-a");
  }
});

test("automatic HotSpot with cumulative online-time limit selects local RouterOS", () => {
  const result = resolve({
    accessType: "hotspot",
    onlineTimeLimitSeconds: 3600,
    siteId: "site-a",
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.authority, "router_local");
    assert.equal(result.accountingSource, "routeros");
  }
});


test("automatic HotSpot with an explicitly assigned NAS preserves local authentication", () => {
  const result = resolve({
    accessType: "hotspot",
    assignedNasDeviceId: "router-a",
    onlineTimeLimitSeconds: 0,
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.authority, "router_local");
    assert.equal(result.accountingSource, "routeros");
  }
});

test("explicit FreeRADIUS fails when no RADIUS database is configured", () => {
  const result = resolve({
    requestedAuthority: "freeradius",
    radiusAvailable: false,
    siteId: "site-a",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "radius_unavailable");
});

test("explicit FreeRADIUS refuses a HotSpot cumulative online-time policy", () => {
  const result = resolve({
    requestedAuthority: "freeradius",
    accessType: "hotspot",
    onlineTimeLimitSeconds: 3600,
    siteId: "site-a",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "policy_conflict");
});

test("an explicit NAS assignment wins over site candidates", () => {
  const result = resolve({ assignedNasDeviceId: "router-b", siteId: "site-a" });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.nasDeviceId, "router-b");
});

test("multiple NAS devices without a site or explicit assignment fail closed", () => {
  const result = resolve();
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "nas_ambiguous");
});

test("multiple NAS devices at one site fail closed", () => {
  const result = resolve({
    siteId: "site-a",
    nasDevices: [...nas, { id: "router-c", siteId: "site-a", vendor: "mikrotik", isActive: true }],
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "nas_ambiguous");
});

test("all provisioning authorities reject unsupported NAS vendors", () => {
  const nasDevices = [{ id: "edge-1", siteId: "site-a", vendor: "cisco", isActive: true }];
  for (const requestedAuthority of ["router_local", "freeradius"] as const) {
    const result = resolve({
      requestedAuthority,
      siteId: "site-a",
      nasDevices,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "unsupported_vendor");
  }
});

test("automatic authority falls back to local RouterOS when FreeRADIUS is absent", () => {
  const result = resolve({
    radiusAvailable: false,
    siteId: "site-a",
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.authority, "router_local");
    assert.equal(result.accountingSource, "routeros");
  }
});

test("site-scoped subscribers do not fall back to routers at another site", () => {
  const result = resolve({
    siteId: "site-missing",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "nas_missing");
});

test("an explicitly assigned inactive NAS is rejected", () => {
  const result = resolve({
    assignedNasDeviceId: "router-offline",
    nasDevices: [{ id: "router-offline", siteId: "site-a", vendor: "mikrotik", isActive: false }],
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "nas_inactive");
});
