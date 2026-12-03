import assert from "node:assert/strict";
import test from "node:test";

import {
  dueNonRenewingExpiryWhere,
  dueRenewalWhere,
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
