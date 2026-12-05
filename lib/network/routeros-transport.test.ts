import assert from "node:assert/strict";
import test from "node:test";

import { RouterOsClient, usesTls } from "./routeros";

function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return run().finally(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("RouterOS TLS is selected for API-SSL port 8729", () => {
  assert.equal(usesTls({ port: 8729 }), true);
  assert.equal(usesTls({ port: 8728 }), false);
  assert.equal(usesTls({ port: 8728, tls: true }), true);
});

test("RouterOS refuses TLS when no trusted CA is configured", async () => {
  await withEnv({
    ROUTEROS_API_PORT: "8729",
    ROUTEROS_API_TLS: "true",
    ROUTEROS_API_CA: undefined,
    ROUTEROS_API_ALLOW_PLAINTEXT: undefined,
  }, async () => {
    const client = new RouterOsClient({
      host: "192.0.2.1",
      username: "test",
      password: "not-a-real-password",
    });
    await assert.rejects(
      client.login(),
      /ROUTEROS_API_CA is not configured/,
    );
  });
});

test("RouterOS refuses plaintext API unless explicitly opted in", async () => {
  await withEnv({
    ROUTEROS_API_PORT: "8728",
    ROUTEROS_API_TLS: "false",
    ROUTEROS_API_CA: undefined,
    ROUTEROS_API_ALLOW_PLAINTEXT: undefined,
  }, async () => {
    const client = new RouterOsClient({
      host: "192.0.2.1",
      username: "test",
      password: "not-a-real-password",
    });
    await assert.rejects(
      client.login(),
      /Plaintext RouterOS API is disabled/,
    );
  });
});
