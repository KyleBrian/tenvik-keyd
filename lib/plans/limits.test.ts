import assert from "node:assert/strict";
import test from "node:test";
import { hotspotDataLimitGigabytes } from "./limits";

const GIB = 1024n * 1024n * 1024n;

test("preserves fractional HotSpot quotas when loading a plan for editing", () => {
  assert.equal(hotspotDataLimitGigabytes((50n * GIB) / 100n), 0.5);
  assert.equal(hotspotDataLimitGigabytes((125n * GIB) / 100n), 1.25);
  assert.equal(hotspotDataLimitGigabytes((250n * GIB) / 100n), 2.5);
});

test("treats zero and negative stored quotas as unlimited", () => {
  assert.equal(hotspotDataLimitGigabytes(0n), 0);
  assert.equal(hotspotDataLimitGigabytes(-1n), 0);
});


import { fairUseAllowanceBytes } from "./limits";

const GIBIBYTE = 1024n * 1024n * 1024n;

test("zero remains the explicit unlimited fair-use allowance", () => {
  assert.equal(fairUseAllowanceBytes(0), 0n);
});

test("valid positive allowances preserve whole-GiB rounding", () => {
  assert.equal(fairUseAllowanceBytes(1), GIBIBYTE);
  assert.equal(fairUseAllowanceBytes(1.6), 2n * GIBIBYTE);
});

test("fractional values below half a GiB preserve the existing zero rounding", () => {
  assert.equal(fairUseAllowanceBytes(0.4), 0n);
});

test("negative, non-finite and database-overflowing allowances are rejected", () => {
  assert.equal(fairUseAllowanceBytes(-1), null);
  assert.equal(fairUseAllowanceBytes(Number.NaN), null);
  assert.equal(fairUseAllowanceBytes(Number.POSITIVE_INFINITY), null);
  assert.equal(fairUseAllowanceBytes(Number.MAX_VALUE), null);
});
