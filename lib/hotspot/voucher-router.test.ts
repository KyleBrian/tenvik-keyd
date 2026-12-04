import assert from "node:assert/strict";
import test from "node:test";
import { selectVoucherRouterId } from "./voucher-router";

test("uses the batch router when the captive portal did not supply one", () => {
  assert.deepEqual(selectVoucherRouterId(null, "router-a"), { ok: true, routerId: "router-a" });
});

test("accepts a captive-portal router that matches the batch scope", () => {
  assert.deepEqual(selectVoucherRouterId("router-a", "router-a"), { ok: true, routerId: "router-a" });
});

test("rejects a captive-portal router that conflicts with the batch scope", () => {
  assert.deepEqual(selectVoucherRouterId("router-b", "router-a"), {
    ok: false,
    error: "this voucher series is restricted to a different router",
  });
});

test("uses the requested router for an unscoped batch", () => {
  assert.deepEqual(selectVoucherRouterId("router-b", null), { ok: true, routerId: "router-b" });
});
