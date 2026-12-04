import assert from "node:assert/strict";
import test from "node:test";
import {
  JOB_LEASE_SECONDS,
  JOB_MAX_ATTEMPTS,
  isJobLeaseActive,
  isJobLeaseExpired,
} from "./lease";

test("worker lease duration exceeds the maximum worker HTTP request window", () => {
  assert.ok(JOB_LEASE_SECONDS * 1000 > 180_000);
});

test("job attempts have one shared retry ceiling", () => {
  assert.equal(JOB_MAX_ATTEMPTS, 5);
});

test("a future running lease is active and cannot be claimed manually", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");
  const lockedUntil = new Date("2026-12-04T12:04:00.000Z");

  assert.equal(isJobLeaseActive("running", lockedUntil, now), true);
  assert.equal(isJobLeaseExpired("running", lockedUntil, now), false);
});

test("an expired or missing running lease is recoverable", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");

  assert.equal(
    isJobLeaseExpired("running", new Date("2026-12-04T11:59:59.000Z"), now),
    true,
  );
  assert.equal(isJobLeaseExpired("running", null, now), true);
  assert.equal(
    isJobLeaseExpired("running", new Date("2026-12-04T12:00:00.000Z"), now),
    true,
  );
});

test("pending jobs are not treated as expired running leases", () => {
  assert.equal(isJobLeaseActive("pending", null), false);
  assert.equal(isJobLeaseExpired("pending", null), false);
});
