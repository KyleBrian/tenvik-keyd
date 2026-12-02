import assert from "node:assert/strict";
import test from "node:test";
import { safeReturnTo } from "./return-to";

test("accepts safe same-origin application paths", () => {
  assert.equal(safeReturnTo("/dashboard?tab=usage#today"), "/dashboard?tab=usage#today");
  assert.equal(safeReturnTo("/invitations/token-123"), "/invitations/token-123");
});

test("rejects external, protocol-relative and normalized external redirects", () => {
  assert.equal(safeReturnTo("https://attacker.example"), null);
  assert.equal(safeReturnTo("//attacker.example"), null);
  assert.equal(safeReturnTo("/a/..//attacker.example"), null);
  assert.equal(safeReturnTo("/\\\\attacker.example"), null);
});

test("rejects auth loops and repeated query parameters", () => {
  assert.equal(safeReturnTo("/login"), null);
  assert.equal(safeReturnTo("/api/auth/bridge"), null);
  assert.equal(safeReturnTo(["/dashboard", "/account"]), null);
});
