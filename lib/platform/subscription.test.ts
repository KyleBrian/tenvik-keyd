import assert from "node:assert/strict";
import test from "node:test";
import { derivePlatformSubscriptionState } from "./subscription";

const now = new Date("2026-12-21T10:00:00.000Z");

test("trialing workspace remains trialing before its trial ends", () => {
  assert.equal(
    derivePlatformSubscriptionState({
      status: "trialing",
      trialEndsAt: new Date("2026-12-22T10:00:00.000Z"),
      trialConvertedAt: null,
      currentPeriodEnd: null,
      now,
    }),
    "trialing",
  );
});

test("trialing workspace expires at the trial boundary", () => {
  assert.equal(
    derivePlatformSubscriptionState({
      status: "trialing",
      trialEndsAt: new Date("2026-12-20T10:00:00.000Z"),
      trialConvertedAt: null,
      currentPeriodEnd: null,
      now,
    }),
    "expired",
  );
});

test("a converted trial resolves to active", () => {
  assert.equal(
    derivePlatformSubscriptionState({
      status: "trialing",
      trialEndsAt: new Date("2026-12-20T10:00:00.000Z"),
      trialConvertedAt: new Date("2026-12-19T10:00:00.000Z"),
      currentPeriodEnd: null,
      now,
    }),
    "active",
  );
});

test("an active subscription expires at its billing boundary", () => {
  assert.equal(
    derivePlatformSubscriptionState({
      status: "active",
      trialEndsAt: null,
      trialConvertedAt: null,
      currentPeriodEnd: new Date("2026-12-20T10:00:00.000Z"),
      now,
    }),
    "expired",
  );
});

test("unknown subscription statuses fail closed as unassigned", () => {
  assert.equal(
    derivePlatformSubscriptionState({
      status: "unknown",
      trialEndsAt: null,
      trialConvertedAt: null,
      currentPeriodEnd: null,
      now,
    }),
    "unassigned",
  );
});
