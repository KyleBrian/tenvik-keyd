import assert from "node:assert/strict";
import test from "node:test";

import { hashSecret } from "./crypto";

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
