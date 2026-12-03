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
