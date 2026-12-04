import assert from "node:assert/strict";
import test from "node:test";

import {
  clearFastTrackDegradation,
  hasFastTrackDegradation,
  mergeFastTrackDegradation,
} from "./fair-use-state";

const warning = "Fair-use degraded: FastTrack is enabled. simple queues are bypassed.";

test("detects and removes a FastTrack warning after an unrelated error", () => {
  const previous = "Router credential refresh failed.\n" + warning;
  assert.equal(hasFastTrackDegradation(previous), true);
  assert.equal(clearFastTrackDegradation(previous), "Router credential refresh failed.");
});

test("keeps unrelated degraded state after FastTrack recovery", () => {
  const previous = "Router credential refresh failed.\n" + warning;
  const remaining = clearFastTrackDegradation(previous);
  assert.equal(remaining, "Router credential refresh failed.");
  assert.equal(hasFastTrackDegradation(remaining), false);
});

test("replaces repeated FastTrack warnings instead of appending duplicates", () => {
  const previous = "Router credential refresh failed.\n" + warning;
  assert.equal(
    mergeFastTrackDegradation(previous, "Fair-use degraded: FastTrack is enabled. router queue is bypassed."),
    "Router credential refresh failed.\nFair-use degraded: FastTrack is enabled. router queue is bypassed.",
  );
});

test("caps retained diagnostics and handles empty state", () => {
  assert.equal(clearFastTrackDegradation(warning), null);
  assert.equal(hasFastTrackDegradation(null), false);
  assert.ok(mergeFastTrackDegradation("x".repeat(2500), warning).length <= 2000);
});
