import assert from "node:assert/strict";
import test from "node:test";

import {
  dueNonRenewingExpiryWhere,
  dueRenewalWhere,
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
