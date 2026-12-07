import assert from "node:assert/strict";
import test from "node:test";
import {
  createSiteRuntimeDeviceCode,
  hashSiteRuntimeDeviceCode,
  normalizeSiteRuntimeDeviceCode,
} from "./device-authorization";

test("creates a high-entropy, fixed-length setup code", () => {
  const code = createSiteRuntimeDeviceCode();
  assert.match(code, /^[A-F0-9]{16}$/);
  assert.equal(createSiteRuntimeDeviceCode().length, 16);
});

test("normalizes grouped and lower-case code entry", () => {
  assert.equal(normalizeSiteRuntimeDeviceCode("ab12-cd34-ef56-7890"), "AB12CD34EF567890");
  assert.equal(normalizeSiteRuntimeDeviceCode("AB12CDEF34567890"), "AB12CDEF34567890");
});

test("rejects malformed and short setup codes", () => {
  for (const value of ["", "ABCD", "AB12-CD34-EF56-789Z", "AB12 CD34 EF56", "12345678901234567"]) {
    assert.equal(normalizeSiteRuntimeDeviceCode(value), null);
  }
});

test("hashes normalized codes deterministically without retaining the code", () => {
  const hash = hashSiteRuntimeDeviceCode("ab12-cd34-ef56-7890");
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, hashSiteRuntimeDeviceCode("AB12CD34EF567890"));
  assert.notEqual(hash, "AB12CD34EF567890");
  assert.throws(() => hashSiteRuntimeDeviceCode("bad"));
});
