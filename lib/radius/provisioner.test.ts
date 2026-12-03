import assert from "node:assert/strict";
import test from "node:test";

import { projectPlanToAttributes } from "./provisioner";

test("MikroTik HotSpot replies include the hard traffic limit separately from fair use", () => {
  const attributes = projectPlanToAttributes(
    {
      downloadKbps: 10_000,
      uploadKbps: 2_000,
      dataCapBytes: 5n * 1024n * 1024n * 1024n,
      hotspotDataLimitBytes: 2n * 1024n * 1024n * 1024n,
      accessType: "hotspot",
    },
    "mikrotik",
  );

  assert.deepEqual(attributes, [
    { attribute: "Mikrotik-Rate-Limit", value: "2M/10M" },
    { attribute: "Mikrotik-Total-Limit", value: "2147483648" },
  ]);
});

test("PPPoE and unlimited HotSpot plans do not receive a HotSpot total limit", () => {
  const pppoe = projectPlanToAttributes(
    {
      downloadKbps: 10_000,
      uploadKbps: 2_000,
      hotspotDataLimitBytes: 2n * 1024n * 1024n * 1024n,
      accessType: "pppoe",
    },
    "mikrotik",
  );
  const unlimited = projectPlanToAttributes(
    {
      downloadKbps: 10_000,
      uploadKbps: 2_000,
      hotspotDataLimitBytes: 0n,
      accessType: "hotspot",
    },
    "mikrotik",
  );

  assert.equal(pppoe.some((item) => item.attribute === "Mikrotik-Total-Limit"), false);
  assert.equal(unlimited.some((item) => item.attribute === "Mikrotik-Total-Limit"), false);
});
