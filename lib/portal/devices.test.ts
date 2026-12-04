import assert from "node:assert/strict";
import test from "node:test";
import { hotspotEntryIdsForDevice, normaliseMacAddress } from "./devices";

test("normalises common station MAC formats", () => {
  assert.equal(normaliseMacAddress("aa:bb:cc:dd:ee:ff"), "AA:BB:CC:DD:EE:FF");
  assert.equal(normaliseMacAddress("aa-bb-cc-dd-ee-ff"), "AA:BB:CC:DD:EE:FF");
  assert.equal(normaliseMacAddress("aabb.ccdd.eeff"), "AA:BB:CC:DD:EE:FF");
  assert.equal(normaliseMacAddress("AABBCCDDEEFF"), "AA:BB:CC:DD:EE:FF");
});

test("rejects malformed, multicast, zero and broadcast MAC addresses", () => {
  assert.equal(normaliseMacAddress("not-a-mac"), null);
  assert.equal(normaliseMacAddress("AA:BB:CC:DD:EE"), null);
  assert.equal(normaliseMacAddress("01:00:5E:00:00:01"), null);
  assert.equal(normaliseMacAddress("00:00:00:00:00:00"), null);
  assert.equal(normaliseMacAddress("FF:FF:FF:FF:FF:FF"), null);
});

test("matches RouterOS entries by both username and station MAC", () => {
  const rows = [
    { ".id": "*1", user: "voucher-a", "mac-address": "AA:BB:CC:DD:EE:FF" },
    { ".id": "*2", user: "voucher-b", "mac-address": "AA:BB:CC:DD:EE:FF" },
    { ".id": "*3", user: "voucher-a", "mac-address": "00:11:22:33:44:55" },
    { ".id": "*4", name: "voucher-a", "mac-address": "aa-bb-cc-dd-ee-ff" },
  ];
  assert.deepEqual(
    hotspotEntryIdsForDevice(rows, "voucher-a", "aa:bb:cc:dd:ee:ff"),
    ["*1", "*4"],
  );
});
