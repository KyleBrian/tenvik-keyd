import assert from "node:assert/strict";
import test from "node:test";
import { isPlatformPermissionAllowed } from "./permissions";

test("Android staff sessions cannot mutate network infrastructure", () => {
  assert.equal(isPlatformPermissionAllowed("android", "manageNetwork"), false);
});

test("Android retains read-only network visibility", () => {
  assert.equal(isPlatformPermissionAllowed("android", "viewNetwork"), true);
});

test("Android billing and subscriber permissions are not blocked by the network boundary", () => {
  assert.equal(isPlatformPermissionAllowed("android", "manageBilling"), true);
  assert.equal(isPlatformPermissionAllowed("android", "manageSubscribers"), true);
});

test("web and desktop retain their role-governed network permission", () => {
  assert.equal(isPlatformPermissionAllowed("web", "manageNetwork"), true);
  assert.equal(isPlatformPermissionAllowed("desktop", "manageNetwork"), true);
});
