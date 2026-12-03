import assert from "node:assert/strict";
import test from "node:test";

import { decryptSecret, encryptSecret, hashSecret } from "./crypto";

test("secret lookup hashes are deterministic and tenant-context bound", () => {
  const env = { APP_ENCRYPTION_KEY: "test-only-voucher-key" };
  const first = hashSecret("ABCD2345", {
    context: "tenant-a:voucher_code",
    env,
  });

  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(
    first,
    hashSecret("ABCD2345", {
      context: "tenant-a:voucher_code",
      env,
    }),
  );
  assert.notEqual(
    first,
    hashSecret("ABCD2345", {
      context: "tenant-b:voucher_code",
      env,
    }),
  );
  assert.notEqual(
    first,
    hashSecret("ABCD2346", {
      context: "tenant-a:voucher_code",
      env,
    }),
  );
  assert.notEqual(first, "ABCD2345");
});


test("encrypted voucher display values are bound to their tenant and row", () => {
  const env = { APP_ENCRYPTION_KEY: "test-only-voucher-key" };
  const context = "tenant-a:voucher-123:voucher_code";
  const encrypted = encryptSecret("ABCD-2345", { context, env });

  assert.notEqual(encrypted, "ABCD-2345");
  assert.equal(
    decryptSecret(encrypted, { context, env }),
    "ABCD-2345",
  );
  assert.throws(() =>
    decryptSecret(encrypted, {
      context: "tenant-b:voucher-123:voucher_code",
      env,
    }),
  );
});
