import assert from "node:assert/strict";
import test from "node:test";
import { normaliseMacAddress } from "./devices";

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
