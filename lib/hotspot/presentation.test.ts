import assert from "node:assert/strict";
import test from "node:test";
import { formatPortalRate } from "./presentation";

test("formats sub-megabit rates in Kbps without rounding up to Mbps", () => {
  assert.equal(formatPortalRate(512), "512 Kbps");
  assert.equal(formatPortalRate(999), "999 Kbps");
});

test("formats megabit rates to one decimal place when needed", () => {
  assert.equal(formatPortalRate(1000), "1 Mbps");
  assert.equal(formatPortalRate(1500), "1.5 Mbps");
  assert.equal(formatPortalRate(10000), "10 Mbps");
});

test("handles invalid or non-positive rates", () => {
  assert.equal(formatPortalRate(0), "0 Kbps");
  assert.equal(formatPortalRate(-1), "0 Kbps");
  assert.equal(formatPortalRate(Number.NaN), "0 Kbps");
});
