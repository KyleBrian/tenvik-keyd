import assert from "node:assert/strict";
import test from "node:test";

import { isPrismaUniqueConstraintError } from "./prisma-errors";

test("recognises Prisma unique constraint conflicts", () => {
  assert.equal(isPrismaUniqueConstraintError({ code: "P2002" }), true);
});

test("does not classify unrelated failures as unique conflicts", () => {
  assert.equal(isPrismaUniqueConstraintError({ code: "P2025" }), false);
  assert.equal(isPrismaUniqueConstraintError(new Error("database unavailable")), false);
  assert.equal(isPrismaUniqueConstraintError(null), false);
});
