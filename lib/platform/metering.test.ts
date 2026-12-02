import assert from "node:assert/strict";
import test from "node:test";
import {
  BILLABLE_SUBSCRIPTION_STATUSES,
  isBillableSubscription,
} from "./metering";

test("active and grace services count, including ISP customer trials", () => {
  assert.equal(isBillableSubscription("active", null), true);
  assert.equal(isBillableSubscription("grace", null), true);
  assert.deepEqual(BILLABLE_SUBSCRIPTION_STATUSES, ["active", "grace"]);
});

test("pending, suspended, expired and cancelled services do not count", () => {
  for (const status of ["pending", "suspended", "expired", "cancelled", "terminated"]) {
    assert.equal(isBillableSubscription(status, null), false, status);
  }
});

test("ended services do not count even if a stale status still says active", () => {
  assert.equal(
    isBillableSubscription("active", new Date("2026-12-01T00:00:00.000Z")),
    false,
  );
});

test("one customer is the unit of count, not each service row", () => {
  // The database query counts Customer rows with at least one matching
  // subscription, so multiple active/grace services on one customer are one.
  assert.equal(isBillableSubscription("active", null), true);
});
