import assert from "node:assert/strict";
import test from "node:test";
import { canDeliverHotspotAccess, hotspotAccessPeriod, prepaidAccessPeriod } from "./validity";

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


test("prepaid access uses the package validity from its activation time", () => {
  const startedAt = new Date("2026-12-03T10:00:00.000Z");
  const oneDay = prepaidAccessPeriod(startedAt, 1);
  const sevenDays = prepaidAccessPeriod(startedAt, 7);
  const thirtyDays = prepaidAccessPeriod(startedAt, 30);

  assert.equal(oneDay.start.toISOString(), startedAt.toISOString());
  assert.equal(oneDay.end.toISOString(), "2026-12-04T10:00:00.000Z");
  assert.equal(sevenDays.end.toISOString(), "2026-12-10T10:00:00.000Z");
  assert.equal(thirtyDays.end.toISOString(), "2027-01-02T10:00:00.000Z");
});

test("hotspot credentials are not delivered for paused or inactive subscriptions", () => {
  assert.equal(canDeliverHotspotAccess("active", null), true);
  assert.equal(canDeliverHotspotAccess("suspended", null), false);
  assert.equal(canDeliverHotspotAccess("active", "operator"), false);
  assert.equal(canDeliverHotspotAccess("pending", null), false);
});
