import assert from "node:assert/strict";
import test from "node:test";
import { priceForSalesChannel } from "./pricing";

test("recurring sales always use the recurring package price", () => {
  assert.equal(priceForSalesChannel({
    priceMinor: 250_000n,
    prepaidPriceMinor: 8_000n,
  }, "recurring"), 250_000n);
});

test("prepaid sales use their override when one is configured", () => {
  assert.equal(priceForSalesChannel({
    priceMinor: 250_000n,
    prepaidPriceMinor: 8_000n,
  }, "prepaid"), 8_000n);
});

test("legacy packages without a prepaid override retain their original price", () => {
  assert.equal(priceForSalesChannel({ priceMinor: 25_000n }, "prepaid"), 25_000n);
  assert.equal(priceForSalesChannel({ priceMinor: 25_000n, prepaidPriceMinor: null }, "prepaid"), 25_000n);
});
