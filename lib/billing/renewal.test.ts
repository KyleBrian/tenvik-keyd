import assert from "node:assert/strict";
import test from "node:test";

import {
  dueNonRenewingExpiryWhere,
  dueRenewalWhere,
  isExpiryJobCurrent,
  nextRenewalPeriod,
  renewalPlanTerms,
} from "./renewal";

test("automatic renewal excludes prepaid subscriptions", () => {
  const now = new Date("2026-12-03T00:00:00.000Z");

  assert.deepEqual(dueRenewalWhere("tenant-1", now), {
    tenantId: "tenant-1",
    autoRenew: true,
    isTrial: false,
    status: { in: ["active", "grace", "pending"] },
    currentPeriodEnd: { lte: now },
  });
});

test("prepaid expiry selects every ended non-renewing subscription", () => {
  const now = new Date("2026-12-03T00:00:00.000Z");

  assert.deepEqual(dueNonRenewingExpiryWhere("tenant-1", now), {
    tenantId: "tenant-1",
    autoRenew: false,
    status: { in: ["active", "grace"] },
    currentPeriodEnd: { lte: now },
  });
});


test("scheduled package terms govern the renewed period and price", () => {
  const current = { id: "plan-daily", priceMinor: 500n, validityDays: 1 };
  const pending = { id: "plan-weekly", priceMinor: 2500n, validityDays: 7 };
  assert.deepEqual(renewalPlanTerms(current, pending), pending);
});

test("renewal keeps current package terms when no package change is scheduled", () => {
  const current = { id: "plan-daily", priceMinor: 500n, validityDays: 1 };
  assert.deepEqual(renewalPlanTerms(current, null), current);
});


test("a scheduled hotspot package supplies its own renewed validity window", () => {
  const current = { id: "plan-daily", priceMinor: 500n, validityDays: 1 };
  const pending = { id: "plan-weekly", priceMinor: 2500n, validityDays: 7 };
  const effective = renewalPlanTerms(current, pending);
  const now = new Date("2026-12-03T09:00:00.000Z");
  const period = nextRenewalPeriod({
    accessType: "hotspot",
    cycleAnchor: now,
    now,
    validityDays: effective.validityDays,
  });

  assert.equal(
    period.end.getTime() - period.start.getTime(),
    7 * 24 * 60 * 60 * 1000,
  );
});


test("stale expiry jobs cannot suspend a renewed or changed subscription", () => {
  const expected = "2026-12-31T00:00:00.000Z";
  assert.equal(
    isExpiryJobCurrent({
      status: "active",
      currentPeriodEnd: new Date("2027-01-31T00:00:00.000Z"),
    }, expected),
    false,
  );
  assert.equal(
    isExpiryJobCurrent({
      status: "expired",
      currentPeriodEnd: new Date(expected),
    }, expected),
    true,
  );
});

test("monthly renewal uses the original cycle anchor across February", () => {
  const anchor = new Date("2026-01-31T00:00:00.000Z");
  const february = nextRenewalPeriod({
    accessType: "pppoe",
    cycleAnchor: anchor,
    now: new Date("2026-02-28T00:00:00.000Z"),
    validityDays: 30,
  });
  assert.equal(february.start.toISOString(), "2026-02-28T00:00:00.000Z");
  assert.equal(february.end.toISOString(), "2026-03-31T00:00:00.000Z");
});
