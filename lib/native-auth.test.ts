import assert from "node:assert/strict";
import test from "node:test";
import { validNativeState, validPkceChallenge } from "./native-auth";

test("accepts a SHA-256 base64url PKCE challenge", () => {
  assert.equal(validPkceChallenge("A".repeat(43)), true);
  assert.equal(validPkceChallenge("A".repeat(42)), false);
  assert.equal(validPkceChallenge("A".repeat(44)), false);
  assert.equal(validPkceChallenge("A".repeat(42) + "="), false);
});

test("accepts independently generated native state values", () => {
  assert.equal(validNativeState("A".repeat(32)), true);
  assert.equal(validNativeState("A".repeat(128)), true);
  assert.equal(validNativeState("A".repeat(31)), false);
  assert.equal(validNativeState("A".repeat(129)), false);
  assert.equal(validNativeState("A".repeat(42) + "!"), false);
});
