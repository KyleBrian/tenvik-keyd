import assert from "node:assert/strict";
import test from "node:test";

import { effectiveVoucherStatus } from "./vouchers";

test("an unused voucher expires at its redeem-by boundary", () => {
  const now = new Date("2026-12-03T20:00:00.000Z");
  assert.equal(
    effectiveVoucherStatus("unused", new Date(now.getTime() - 1), now),
    "expired",
  );
  assert.equal(effectiveVoucherStatus("unused", now, now), "expired");
  assert.equal(
    effectiveVoucherStatus("unused", new Date(now.getTime() + 1), now),
    "unused",
  );
});

test("redeemed and disabled voucher statuses are not overwritten by code expiry", () => {
  const now = new Date("2026-12-03T20:00:00.000Z");
  const past = new Date(now.getTime() - 1000);
  assert.equal(effectiveVoucherStatus("active", past, now), "active");
  assert.equal(effectiveVoucherStatus("disabled", past, now), "disabled");
  assert.equal(effectiveVoucherStatus("expired", past, now), "expired");
});
