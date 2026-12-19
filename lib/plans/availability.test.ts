import assert from "node:assert/strict";
import test from "node:test";
import {
  canApplyScheduledRecurringPlan,
  canCreateRecurringSubscription,
  canIssuePrepaidVoucher,
  canPublishHotspotOffer,
  supportsPackageAccess,
  type PackageAvailability,
} from "./availability";

const both: PackageAvailability = {
  recurringEnabled: true,
  prepaidEnabled: true,
  supportsPppoe: true,
  supportsHotspot: true,
};

test("sales channels are independent from access technology", () => {
  assert.equal(canCreateRecurringSubscription(both, "pppoe"), true);
  assert.equal(canCreateRecurringSubscription(both, "hotspot"), true);
  assert.equal(canIssuePrepaidVoucher(both, "pppoe"), true);
  assert.equal(canIssuePrepaidVoucher(both, "hotspot"), true);
});

test("recurring-only and prepaid-only offers reject the other sales path", () => {
  assert.equal(canCreateRecurringSubscription({ ...both, prepaidEnabled: false }, "pppoe"), true);
  assert.equal(canIssuePrepaidVoucher({ ...both, prepaidEnabled: false }, "pppoe"), false);
  assert.equal(canCreateRecurringSubscription({ ...both, recurringEnabled: false }, "hotspot"), false);
  assert.equal(canIssuePrepaidVoucher({ ...both, recurringEnabled: false }, "hotspot"), true);
});

test("access-method capability is enforced independently for both sales paths", () => {
  const pppoeOnly = { ...both, supportsHotspot: false };
  assert.equal(canCreateRecurringSubscription(pppoeOnly, "pppoe"), true);
  assert.equal(canCreateRecurringSubscription(pppoeOnly, "hotspot"), false);
  assert.equal(canIssuePrepaidVoucher(pppoeOnly, "pppoe"), true);
  assert.equal(canIssuePrepaidVoucher(pppoeOnly, "hotspot"), false);
});

test("HotSpot portal publication requires an active prepaid HotSpot offer", () => {
  assert.equal(canPublishHotspotOffer({ ...both, isActive: true, isHotspot: true }), true);
  assert.equal(canPublishHotspotOffer({ ...both, isActive: false, isHotspot: true }), false);
  assert.equal(canPublishHotspotOffer({ ...both, isActive: true, isHotspot: false }), false);
  assert.equal(canPublishHotspotOffer({ ...both, prepaidEnabled: false, isActive: true, isHotspot: true }), false);
  assert.equal(canPublishHotspotOffer({ ...both, supportsHotspot: false, isActive: true, isHotspot: true }), false);
});

test("existing subscribers can retain their access method when sales are withdrawn", () => {
  const withdrawn = { ...both, recurringEnabled: false, prepaidEnabled: false };
  assert.equal(supportsPackageAccess(withdrawn, "pppoe"), true);
  assert.equal(supportsPackageAccess(withdrawn, "hotspot"), true);
  assert.equal(canCreateRecurringSubscription(withdrawn, "pppoe"), false);
  assert.equal(canIssuePrepaidVoucher(withdrawn, "hotspot"), false);
});

test("scheduled recurring changes require an active package with compatible recurring access", () => {
  const eligible = { ...both, isActive: true };
  assert.equal(canApplyScheduledRecurringPlan(eligible, "pppoe"), true);
  assert.equal(canApplyScheduledRecurringPlan({ ...eligible, isActive: false }, "pppoe"), false);
  assert.equal(canApplyScheduledRecurringPlan({ ...eligible, recurringEnabled: false }, "pppoe"), false);
  assert.equal(canApplyScheduledRecurringPlan({ ...eligible, supportsPppoe: false }, "pppoe"), false);
  assert.equal(canApplyScheduledRecurringPlan({ ...eligible, supportsHotspot: false }, "hotspot"), false);
});
