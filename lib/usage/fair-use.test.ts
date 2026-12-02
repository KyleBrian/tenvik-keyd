import assert from "node:assert/strict";
import test from "node:test";

import { throttleKbpsFromAttributes } from "./fair-use";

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
