import assert from "node:assert/strict";
import test from "node:test";

import {
  ConnectorOperationEnvelopeSchema,
  ConnectorHeartbeatResponseSchema,
  ConnectorPollResponseSchema,
  ConnectorOperationResultSchema,
  isConnectorOperationFresh,
} from "./protocol";

const now = new Date("2026-12-05T14:00:00.000Z");

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    leaseToken: "l".repeat(64),
    fencingGeneration: 1,
    routerId: "c8e2b0a6-2f71-4190-ab84-4d0e2c2b6e32",
    operation: "router.system.resource.read",
    issuedAt: "2026-12-05T14:00:00.000Z",
    expiresAt: "2026-12-05T14:00:20.000Z",
    ...overrides,
  };
}

function successfulResult(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    leaseToken: "l".repeat(64),
    fencingGeneration: 1,
    operation: "router.system.resource.read",
    completedAt: "2026-12-05T14:00:02.000Z",
    data: {
      kind: "system_resource",
      attributes: { version: "6.47.9", "board-name": "hAP lite" },
    },
    ...overrides,
  };
}

test("accepts the fixed read-only operation envelope", () => {
  assert.equal(ConnectorOperationEnvelopeSchema.safeParse(envelope()).success, true);
});

test("rejects host, credentials and arbitrary RouterOS command fields", () => {
  for (const extra of [
    { host: "192.168.50.1" },
    { username: "admin", password: "secret" },
    { command: ["/system/reboot"] },
  ]) {
    assert.equal(
      ConnectorOperationEnvelopeSchema.safeParse(envelope(extra)).success,
      false,
    );
  }
});

test("rejects operations outside the read-only allowlist", () => {
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(
      envelope({ operation: "router.user.create" }),
    ).success,
    false,
  );
});

test("accepts a valid system-resource result", () => {
  assert.equal(ConnectorOperationResultSchema.safeParse(successfulResult()).success, true);
});

test("rejects result data that does not match its operation", () => {
  const result = successfulResult({
    data: { kind: "system_identity", name: "TENViK-LAB" },
  });

  assert.equal(ConnectorOperationResultSchema.safeParse(result).success, false);
});

test("rejects a result with an unrecognized field", () => {
  const result = {
    ok: false,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    leaseToken: "l".repeat(64),
    fencingGeneration: 1,
    operation: "router.system.resource.read",
    completedAt: "2026-12-05T14:00:02.000Z",
    error: "router_unavailable",
    debug: "private diagnostic",
  };

  assert.equal(ConnectorOperationResultSchema.safeParse(result).success, false);
});

test("accepts a fresh operation within the maximum lifetime", () => {
  const parsed = ConnectorOperationEnvelopeSchema.parse(envelope());
  assert.equal(isConnectorOperationFresh(parsed, now), true);
});

test("rejects expired and overlong operations", () => {
  const expired = ConnectorOperationEnvelopeSchema.parse(
    envelope({ expiresAt: "2026-12-05T13:59:59.000Z" }),
  );
  const overlong = ConnectorOperationEnvelopeSchema.parse(
    envelope({ expiresAt: "2026-12-05T14:01:00.000Z" }),
  );

  assert.equal(isConnectorOperationFresh(expired, now), false);
  assert.equal(isConnectorOperationFresh(overlong, now), false);
});

test("accepts heartbeat and idle-poll responses", () => {
  const timestamp = "2026-12-05T14:00:00.000Z";
  assert.equal(
    ConnectorHeartbeatResponseSchema.safeParse({
      connectorId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
      status: "online",
      serverTime: timestamp,
      pollAfterSeconds: 5,
    }).success,
    true,
  );
  assert.equal(
    ConnectorPollResponseSchema.safeParse({
      operation: null,
      serverTime: timestamp,
      pollAfterSeconds: 5,
    }).success,
    true,
  );
});

test("rejects poll responses containing an unrecognized operation envelope", () => {
  assert.equal(
    ConnectorPollResponseSchema.safeParse({
      operation: { ...envelope(), host: "192.168.50.1" },
      serverTime: "2026-12-05T14:00:00.000Z",
      pollAfterSeconds: 1,
    }).success,
    false,
  );
});

test("rejects unapproved RouterOS resource attributes and oversized values", () => {
  const unknownAttribute = successfulResult({
    data: {
      kind: "system_resource",
      attributes: { password: "must-not-be-accepted" },
    },
  });
  const oversizedValue = successfulResult({
    data: {
      kind: "system_resource",
      attributes: { version: "v".repeat(513) },
    },
  });

  assert.equal(ConnectorOperationResultSchema.safeParse(unknownAttribute).success, false);
  assert.equal(ConnectorOperationResultSchema.safeParse(oversizedValue).success, false);
});

test("rejects fencing generations outside JavaScript's safe integer range", () => {
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(
      envelope({ fencingGeneration: Number.MAX_SAFE_INTEGER + 1 }),
    ).success,
    false,
  );
  assert.equal(
    ConnectorOperationResultSchema.safeParse(
      successfulResult({ fencingGeneration: Number.MAX_SAFE_INTEGER + 1 }),
    ).success,
    false,
  );
});

test("accepts a typed connector failure result", () => {
  const result = {
    ok: false,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    leaseToken: "l".repeat(64),
    fencingGeneration: 1,
    operation: "router.system.identity.read",
    completedAt: "2026-12-05T14:00:02.000Z",
    error: "router_unavailable",
  };

  assert.equal(ConnectorOperationResultSchema.safeParse(result).success, true);
});
