import assert from "node:assert/strict";
import test from "node:test";
import {
  GRACE_DAYS,
  PLATFORM_TIERS,
  allowanceVerdict,
  tierForSubscribers,
} from "./plans";

test("the published prices are the agreed ones", () => {
  const prices = Object.fromEntries(
    PLATFORM_TIERS.map((tier) => [tier.code, tier.priceMinor]),
  );
  assert.equal(prices.starter, 60_000n);
  assert.equal(prices.growth, 120_000n);
  assert.equal(prices.scale, 250_000n);
});

test("the allowances do not overlap, and are ordered", () => {
  const limits = PLATFORM_TIERS.map((tier) => tier.includedSubscribers);
  assert.deepEqual(limits, [250, 1500, 5000]);
});

test("a subscriber count picks the smallest tier that covers it", () => {
  assert.equal(tierForSubscribers(1).code, "starter");
  assert.equal(tierForSubscribers(250).code, "starter");
  assert.equal(tierForSubscribers(251).code, "growth");
  assert.equal(tierForSubscribers(1500).code, "growth");
  assert.equal(tierForSubscribers(1501).code, "scale");
  // Above the largest tier the largest tier is still the answer; the
  // operator is over its allowance rather than quietly unlimited.
  assert.equal(tierForSubscribers(99_999).code, "scale");
});

test("within the allowance there is no grace to speak of", () => {
  const now = new Date("2026-12-10T09:00:00Z");
  assert.deepEqual(
    allowanceVerdict({ limit: 250, used: 250, graceStartedAt: null, now }),
    { state: "within", graceEndsAt: null },
  );
});

test("going over starts the grace once, and it is seven days", () => {
  const first = new Date("2026-12-10T09:00:00Z");
  const started = allowanceVerdict({
    limit: 250,
    used: 251,
    graceStartedAt: null,
    now: first,
  });
  assert.equal(started.state, "grace");
  assert.equal(
    started.graceEndsAt?.toISOString(),
    new Date(first.getTime() + GRACE_DAYS * 86_400_000).toISOString(),
  );

  // A later request reuses the stored start, so the clock does not restart.
  const later = allowanceVerdict({
    limit: 250,
    used: 300,
    graceStartedAt: first,
    now: new Date(first.getTime() + 3 * 86_400_000),
  });
  assert.equal(later.state, "grace");
  assert.equal(later.graceEndsAt?.toISOString(), started.graceEndsAt?.toISOString());
});

test("after the grace the account is over the limit", () => {
  const started = new Date("2026-12-10T09:00:00Z");
  const verdict = allowanceVerdict({
    limit: 250,
    used: 251,
    graceStartedAt: started,
    now: new Date(started.getTime() + GRACE_DAYS * 86_400_000),
  });
  assert.equal(verdict.state, "over");
});

test("dropping back within the allowance ends the grace", () => {
  const started = new Date("2026-12-10T09:00:00Z");
  const verdict = allowanceVerdict({
    limit: 250,
    used: 240,
    graceStartedAt: started,
    now: new Date(started.getTime() + 8 * 86_400_000),
  });
  assert.deepEqual(verdict, { state: "within", graceEndsAt: null });
});

test("every published plan uses the versioned entitlement document contract", () => {
  for (const tier of PLATFORM_TIERS) {
    assert.equal(tier.entitlements.schemaVersion, 1);
    assert.equal(typeof tier.entitlements.features["billing.invoices"], "boolean");
    assert.equal(typeof tier.entitlements.features["notifications.whatsapp"], "boolean");
    assert.deepEqual(tier.entitlements.limits, {});
  }
});

test("higher-tier plan cards spell out their full inclusions without shorthand", () => {
  const starter = PLATFORM_TIERS.find((tier) => tier.code === "starter")!;
  const growth = PLATFORM_TIERS.find((tier) => tier.code === "growth")!;
  const scale = PLATFORM_TIERS.find((tier) => tier.code === "scale")!;

  for (const tier of PLATFORM_TIERS) {
    assert.ok(
      tier.includes.every((item) => !/^Everything in /i.test(item)),
      `${tier.name} must list its own inclusions explicitly`,
    );
  }

  for (const item of starter.includes) {
    assert.ok(growth.includes.includes(item), `Growth must explicitly include: ${item}`);
    assert.ok(scale.includes.includes(item), `Scale must explicitly include: ${item}`);
  }

  for (const item of growth.includes.filter((item) => item !== "Priority support, one business day")) {
    assert.ok(scale.includes.includes(item), `Scale must explicitly include: ${item}`);
  }
  assert.ok(scale.includes.includes("Priority support, same-day response"));
});

test("Growth and Scale retain the explicitly published feature differences", () => {
  const starter = PLATFORM_TIERS.find((tier) => tier.code === "starter")!;
  const growth = PLATFORM_TIERS.find((tier) => tier.code === "growth")!;
  const scale = PLATFORM_TIERS.find((tier) => tier.code === "scale")!;

  assert.equal(starter.entitlements.features["notifications.whatsapp"], false);
  assert.equal(starter.entitlements.features["support.priority"], false);
  assert.equal(growth.entitlements.features["notifications.whatsapp"], true);
  assert.equal(growth.entitlements.features["support.priority"], true);
  assert.deepEqual(scale.entitlements.features, growth.entitlements.features);
});
