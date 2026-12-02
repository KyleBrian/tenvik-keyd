import assert from "node:assert/strict";
import test from "node:test";
import { normalizePlanName } from "./normalize-name";

test("collapses repeated spaces, tabs and line breaks", () => {
  assert.equal(
    normalizePlanName("Home 10 Mbps"),
    normalizePlanName("  HOME\t  10   Mbps  "),
  );
});

test("normalizes Unicode compatibility forms", () => {
  assert.equal(
    normalizePlanName("Ｆｉｂｒｅ 20 Mbps"),
    normalizePlanName("Fibre 20 Mbps"),
  );
});

test("does not collapse distinct package names", () => {
  assert.notEqual(
    normalizePlanName("Home 10 Mbps"),
    normalizePlanName("Home 20 Mbps"),
  );
});
