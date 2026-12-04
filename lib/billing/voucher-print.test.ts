import assert from "node:assert/strict";
import test from "node:test";

import { csvCell } from "./voucher-print";

function decodedCell(cell: string): string {
  if (!cell.startsWith('"')) return cell;
  return cell.slice(1, -1).replace(/""/g, '"');
}

test("neutralizes spreadsheet formulas after leading whitespace and controls", () => {
  for (const value of [
    "=1+1",
    " +SUM(A1:A2)",
    "\t@SUM(1,1)",
    "\r-1+2",
    "\n+cmd",
    "\uFEFF=1+1",
    "\u200B@SUM(1,1)",
  ]) {
    assert.equal(decodedCell(csvCell(value)), `'${value}`);
  }
});

test("preserves ordinary values and escapes CSV quotes", () => {
  assert.equal(csvCell("normal plan"), "normal plan");
  assert.equal(csvCell('plan, "premium"'), '"plan, ""premium"""');
  assert.equal(csvCell("  ordinary"), "  ordinary");
});
