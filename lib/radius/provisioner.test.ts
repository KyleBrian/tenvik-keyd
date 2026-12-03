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
      maxDevices: 3,
    },
    "mikrotik",
  );

  assert.deepEqual(attributes, [
    { attribute: "Mikrotik-Rate-Limit", value: "2M/10M" },
    { attribute: "Port-Limit", value: "3" },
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


test("MikroTik HotSpot traffic limits above 4 GiB use the gigawords attribute", () => {
  const total = 6n * 1024n * 1024n * 1024n;
  const attributes = projectPlanToAttributes(
    {
      downloadKbps: 10_000,
      uploadKbps: 2_000,
      hotspotDataLimitBytes: total,
      accessType: "hotspot",
    },
    "mikrotik",
  );

  assert.deepEqual(
    attributes.filter((item) => item.attribute.startsWith("Mikrotik-Total-Limit")),
    [
      {
        attribute: "Mikrotik-Total-Limit",
        value: (total % 4_294_967_296n).toString(),
      },
      {
        attribute: "Mikrotik-Total-Limit-Gigawords",
        value: (total / 4_294_967_296n).toString(),
      },
    ],
  );
});


test("MikroTik reply selects the RouterOS profile that carries shared device policy", () => {
  const attributes = projectPlanToAttributes(
    {
      downloadKbps: 10_000,
      uploadKbps: 2_000,
      accessType: "hotspot",
      mikrotikProfile: "family-10m",
    },
    "mikrotik",
  );

  assert.equal(
    attributes.find((item) => item.attribute === "Mikrotik-Group")?.value,
    "family-10m",
  );
});
