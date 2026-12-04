import assert from "node:assert/strict";
import test from "node:test";

import {
  encryptCredential,
  isLegacyPlaintext,
  readCredential,
} from "./credentials";

if (!process.env.APP_ENCRYPTION_KEY?.trim()) {
  process.env.APP_ENCRYPTION_KEY = "a".repeat(64);
}

test("M-Pesa initiator passwords use a tenant-and-field-bound credential context", () => {
  const encrypted = encryptCredential(
    "tenant-a",
    "mpesa_initiator_password",
    "operator-secret",
  );

  assert.ok(encrypted);
  assert.equal(
    readCredential("tenant-a", "mpesa_initiator_password", encrypted),
    "operator-secret",
  );
  assert.throws(() =>
    readCredential("tenant-b", "mpesa_initiator_password", encrypted),
  );
});

test("legacy initiator passwords remain readable and are flagged until migrated", () => {
  assert.equal(
    readCredential(
      "tenant-a",
      "mpesa_initiator_password",
      "legacy-operator-secret",
    ),
    "legacy-operator-secret",
  );
  assert.equal(isLegacyPlaintext("legacy-operator-secret"), true);
  assert.equal(isLegacyPlaintext(""), false);
});
