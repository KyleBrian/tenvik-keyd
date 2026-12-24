import assert from "node:assert/strict";
import test from "node:test";

import {
  hashNetworkConnectorToken,
  readNetworkConnectorBearer,
} from "./auth";

const token = `tnv_conn_${"a".repeat(43)}`;

test("accepts a well-formed connector bearer token", () => {
  const request = new Request("https://tenvik.example/api/network/connectors/heartbeat", {
    headers: { authorization: `Bearer ${token}` },
  });

  assert.equal(readNetworkConnectorBearer(request), token);
});

test("accepts case-insensitive bearer scheme", () => {
  const request = new Request("https://tenvik.example/api/network/connectors/heartbeat", {
    headers: { authorization: `bEaReR ${token}` },
  });

  assert.equal(readNetworkConnectorBearer(request), token);
});

test("rejects missing, malformed and incorrectly sized credentials", () => {
  for (const authorization of [null, "Basic abc", "Bearer", "Bearer tnv_conn_short"]) {
    const headers = authorization ? { authorization } : undefined;
    const request = new Request("https://tenvik.example/api/network/connectors/heartbeat", {
      headers,
    });
    assert.equal(readNetworkConnectorBearer(request), null);
  }
});

test("hashes the full token deterministically without returning it", () => {
  const hash = hashNetworkConnectorToken(token);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, hashNetworkConnectorToken(token));
  assert.notEqual(hash, token);
});
