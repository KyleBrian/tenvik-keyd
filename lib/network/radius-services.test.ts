import assert from "node:assert/strict";
import test from "node:test";
import { radiusServicesForAccessTypes } from "./radius-services";

test("only PPP is selected for PPPoE subscribers", () => {
  assert.deepEqual(radiusServicesForAccessTypes(["pppoe"]), ["ppp"]);
});

test("only HotSpot is selected for HotSpot subscribers", () => {
  assert.deepEqual(radiusServicesForAccessTypes(["hotspot"]), ["hotspot"]);
});

test("mixed subscribers enable both services once", () => {
  assert.deepEqual(radiusServicesForAccessTypes(["pppoe", "hotspot", "pppoe"]), ["ppp", "hotspot"]);
});

test("an unassigned new NAS is prepared for supported access methods", () => {
  assert.deepEqual(radiusServicesForAccessTypes([]), ["ppp", "hotspot"]);
});
