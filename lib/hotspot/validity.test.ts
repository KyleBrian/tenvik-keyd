import assert from "node:assert/strict";
import test from "node:test";
import { hotspotAccessPeriod } from "./validity";

test("hotspot access lasts the package's configured number of days", () => {
  const start = new Date("2026-12-03T10:15:00.000Z");
  const period = hotspotAccessPeriod(start, 7);

  assert.equal(period.start.toISOString(), start.toISOString());
  assert.equal(period.end.toISOString(), "2026-12-10T10:15:00.000Z");
});

test("a 30-day package is exactly 30 days, not a calendar month", () => {
  const start = new Date("2026-01-31T12:00:00.000Z");
  const period = hotspotAccessPeriod(start, 30);

  assert.equal(period.end.toISOString(), "2026-03-02T12:00:00.000Z");
});

test("invalid hotspot validity is rejected", () => {
  for (const days of [0, -1, 1.5, 3651, Number.NaN]) {
    assert.throws(() => hotspotAccessPeriod(new Date(), days), RangeError);
  }
});
