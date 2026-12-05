import assert from "node:assert/strict";
import test from "node:test";

import { throttleKbpsFromAttributes, throttleUploadKbpsFromAttributes } from "./fair-use";

test("fair-use reporting reads the applied local-auth queue rate", () => {
  assert.equal(
    throttleKbpsFromAttributes([
      { attribute: "Tenvik-Local-Queue", value: "512" },
    ]),
    512,
  );
});

test("invalid local-auth queue rate is not reported as a speed", () => {
  assert.equal(
    throttleKbpsFromAttributes([
      { attribute: "Tenvik-Local-Queue", value: "unlimited" },
    ]),
    null,
  );
});


test("fair-use reporting reads both directions from a local queue marker", () => {
  const attributes = [{ attribute: "Tenvik-Local-Queue", value: "512/128" }];
  assert.equal(throttleKbpsFromAttributes(attributes), 512);
  assert.equal(throttleUploadKbpsFromAttributes(attributes), 128);
});

test("fair-use reporting reads upload direction from MikroTik rate limits", () => {
  assert.equal(throttleUploadKbpsFromAttributes([
    { attribute: "Mikrotik-Rate-Limit", value: "512k/2M" },
  ]), 512);
});
