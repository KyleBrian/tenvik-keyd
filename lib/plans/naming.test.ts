import assert from "node:assert/strict";
import test from "node:test";
import { groupNameFor, slugify } from "./identity";

test("new RADIUS group identity is derived from the tenant-unique package slug", () => {
  const slug = "home-10mbps-2";
  assert.equal(slugify(slug), slug);
  assert.equal(groupNameFor(slug), slug);
});

test("a different package slug produces a different initial RADIUS identity", () => {
  const persistedGroup = groupNameFor("home-10mbps");
  const renamedPackageSlug = "family-10mbps";
  assert.equal(persistedGroup, "home-10mbps");
  assert.notEqual(persistedGroup, groupNameFor(renamedPackageSlug));
});
