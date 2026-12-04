import assert from "node:assert/strict";
import test from "node:test";

import { csvCell } from "./voucher-print";

test("neutralizes spreadsheet formulas after leading whitespace and controls", () => {
  for (const value of ["=1+1", " +SUM(A1:A2)", "\t@SUM(1,1)", "\r-1+2", "\n+cmd"]) {
    const cell = csvCell(value);
    assert.ok(cell.startsWith("\'") || cell.startsWith('"\''), `expected formula text marker for ${JSON.stringify(value)}`);
    assert.ok(cell.includes("'"), `expected text marker for ${JSON.stringify(value)}`);
    assert.ok(!/^[\s\uFEFF\u200B]*[=+\-@]/u.test(cell.slice(1)));
  }
});

test("preserves ordinary values and escapes CSV quotes", () => {
  assert.equal(csvCell("normal plan"), "normal plan");
  assert.equal(csvCell('plan, "premium"'), '"plan, ""premium"""');
  assert.equal(csvCell("  ordinary"), "  ordinary");
});
