import assert from "node:assert/strict";
import test from "node:test";
import { canResumeSubscription, SUSPEND_REASON } from "./lifecycle";

test("only an operator-paused subscription can be resumed manually", () => {
  assert.equal(canResumeSubscription("suspended", SUSPEND_REASON.operatorPause), true);
  assert.equal(canResumeSubscription("suspended", SUSPEND_REASON.payment), false);
  assert.equal(canResumeSubscription("suspended", SUSPEND_REASON.dunning), false);
  assert.equal(canResumeSubscription("suspended", null), false);
});

test("ended and already-active subscriptions cannot be resumed", () => {
  for (const status of ["active", "pending", "grace", "expired", "cancelled", "terminated"]) {
    assert.equal(canResumeSubscription(status, SUSPEND_REASON.operatorPause), false, status);
  }
});
