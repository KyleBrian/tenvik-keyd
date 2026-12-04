import assert from "node:assert/strict";
import test from "node:test";
import { voucherBatchDisableWhere } from "./voucher-batch-policy";

test("batch withdrawal targets only unexpired unused vouchers in one tenant and batch", () => {
  const now = new Date("2026-12-03T20:00:00.000Z");
  assert.deepEqual(voucherBatchDisableWhere("tenant-a", "batch-1", now), {
    tenantId: "tenant-a",
    batchId: "batch-1",
    status: "unused",
    expiresAt: { gt: now },
  });
});
