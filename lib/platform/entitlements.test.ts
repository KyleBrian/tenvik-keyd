import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateSubscriberAllowance,
  getPlatformLimit,
  isPlatformFeatureEnabled,
  parsePlatformEntitlements,
} from "./entitlements";

test("the existing empty JSON default grants no features or limits", () => {
  const parsed = parsePlatformEntitlements({});
  assert.equal(parsed.ok, true);
  assert.equal(isPlatformFeatureEnabled({}, "reports.export"), false);
  assert.deepEqual(getPlatformLimit({}, "staff.users"), {
    ok: true,
    limit: null,
  });
});

test("schema version 1 resolves explicitly enabled and disabled features", () => {
  const entitlements = {
    schemaVersion: 1,
    features: {
      "reports.export": true,
      "network.radius": false,
    },
    limits: {},
  };

  assert.equal(isPlatformFeatureEnabled(entitlements, "reports.export"), true);
  assert.equal(isPlatformFeatureEnabled(entitlements, "network.radius"), false);
  assert.equal(isPlatformFeatureEnabled(entitlements, "billing.invoices"), false);
});

test("unknown schema versions and unknown top-level keys fail closed", () => {
  assert.deepEqual(
    parsePlatformEntitlements({
      schemaVersion: 2,
      features: {},
      limits: {},
    }),
    { ok: false, reason: "unsupported_schema_version" },
  );

  assert.deepEqual(
    parsePlatformEntitlements({
      schemaVersion: 1,
      features: {},
      limits: {},
      wildcard: true,
    }),
    { ok: false, reason: "invalid_document_keys" },
  );
});

test("malformed feature entries never grant access", () => {
  const malformed = {
    schemaVersion: 1,
    features: {
      "reports.export": "true",
    },
    limits: {},
  };

  assert.equal(isPlatformFeatureEnabled(malformed, "reports.export"), false);
  assert.deepEqual(parsePlatformEntitlements(malformed), {
    ok: false,
    reason: "invalid_features",
  });
});

test("limits accept non-negative safe integers only", () => {
  const entitlements = {
    schemaVersion: 1,
    features: {},
    limits: {
      "staff.users": 5,
      "sites.count": 0,
    },
  };

  assert.deepEqual(getPlatformLimit(entitlements, "staff.users"), {
    ok: true,
    limit: 5,
  });
  assert.deepEqual(getPlatformLimit(entitlements, "sites.count"), {
    ok: true,
    limit: 0,
  });
  assert.deepEqual(getPlatformLimit(entitlements, "api.keys"), {
    ok: true,
    limit: null,
  });
  assert.deepEqual(
    parsePlatformEntitlements({
      schemaVersion: 1,
      features: {},
      limits: { "staff.users": -1 },
    }),
    { ok: false, reason: "invalid_limits" },
  );
});

test("entitlement keys must be canonical and malformed keys fail closed", () => {
  const entitlements = {
    schemaVersion: 1,
    features: { "Reports.Export": true },
    limits: {},
  };

  assert.equal(isPlatformFeatureEnabled(entitlements, "Reports.Export"), false);
  assert.deepEqual(getPlatformLimit({}, "staff users"), {
    ok: false,
    reason: "invalid_limit_key",
  });
});

test("subscriber allowance reports headroom without enforcing access", () => {
  assert.deepEqual(evaluateSubscriberAllowance(100, 72), {
    ok: true,
    value: {
      included: 100,
      used: 72,
      remaining: 28,
      overBy: 0,
      withinAllowance: true,
    },
  });

  assert.deepEqual(evaluateSubscriberAllowance(100, 108), {
    ok: true,
    value: {
      included: 100,
      used: 108,
      remaining: 0,
      overBy: 8,
      withinAllowance: false,
    },
  });
});

test("invalid subscriber counts are rejected instead of coerced", () => {
  assert.deepEqual(evaluateSubscriberAllowance(0, 1), {
    ok: false,
    reason: "invalid_included_allowance",
  });
  assert.deepEqual(evaluateSubscriberAllowance(100, -1), {
    ok: false,
    reason: "invalid_billable_count",
  });
});
