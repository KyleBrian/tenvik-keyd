import assert from "node:assert/strict";
import test from "node:test";
import {
  throttleKbpsFromAttributes,
  throttleUploadKbpsFromAttributes,
} from "./fair-use";

for (const marker of ["Tenvik-Local-Queue", "Tenvik-Connector-Queue"]) {
  test(`${marker} reports the actual download and upload throttle rates`, () => {
    const attributes = [{ attribute: marker, value: "1024/512" }];

    assert.equal(throttleKbpsFromAttributes(attributes), 1024);
    assert.equal(throttleUploadKbpsFromAttributes(attributes), 512);
  });
}
