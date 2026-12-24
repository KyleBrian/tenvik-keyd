import assert from "node:assert/strict";
import test from "node:test";

import {
  ConnectorOperationEnvelopeSchema,
  ConnectorHeartbeatResponseSchema,
  ConnectorPollResponseSchema,
  ConnectorOperationResultSchema,
  ConnectorStoredSessionResultSchema,
  isConnectorOperationFresh,
  RouterOsOperationInputSchema,
  ConnectorStoredQueueResultSchema,
  ConnectorStoredQueueCleanupResultSchema,
  ConnectorStoredAccessAccountResultSchema,
  accessAccountOwnershipComment,
  RadiusWirePersistedOperationInputSchema,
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
    input: {},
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


test("accepts bounded PPPoE and hotspot active-session result payloads", () => {
  const session = {
    sessionKey: "*1",
    username: "subscriber-1",
    uptime: "1h2m3s",
    bytesIn: "123456",
    bytesOut: "654321",
    macAddress: "AA:BB:CC:DD:EE:FF",
    ipAddress: "192.168.60.10",
  };
  for (const [operation, kind] of [
    ["router.pppoe.active.read", "pppoe_sessions"],
    ["router.hotspot.active.read", "hotspot_sessions"],
  ] as const) {
    const envelopeResult = successfulResult({
      operation,
      data: { kind, sessions: [session] },
    });
    assert.equal(ConnectorOperationResultSchema.safeParse(envelopeResult).success, true);
    assert.equal(
      ConnectorOperationEnvelopeSchema.safeParse(envelope({ operation })).success,
      true,
    );
  }
});

test("rejects active-session result data that does not match the requested access type", () => {
  const result = successfulResult({
    operation: "router.pppoe.active.read",
    data: { kind: "hotspot_sessions", sessions: [] },
  });
  assert.equal(ConnectorOperationResultSchema.safeParse(result).success, false);
});

test("rejects malformed or excessive active-session snapshots", () => {
  const invalidCounter = successfulResult({
    operation: "router.pppoe.active.read",
    data: {
      kind: "pppoe_sessions",
      sessions: [{
        sessionKey: "*1",
        username: "subscriber-1",
        uptime: "10m",
        bytesIn: "12MB",
        bytesOut: "200",
        macAddress: null,
        ipAddress: "192.168.60.10",
      }],
    },
  });
  const excessive = successfulResult({
    operation: "router.hotspot.active.read",
    data: {
      kind: "hotspot_sessions",
      sessions: Array.from({ length: 101 }, (_, index) => ({
        sessionKey: String(index),
        username: "subscriber-1",
        uptime: "10m",
        bytesIn: "12",
        bytesOut: "20",
        macAddress: null,
        ipAddress: null,
      })),
    },
  });

  assert.equal(ConnectorOperationResultSchema.safeParse(invalidCounter).success, false);
  assert.equal(ConnectorOperationResultSchema.safeParse(excessive).success, false);
});

test("accepts a typed result-limit failure without exposing router details", () => {
  const result = {
    ok: false,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    leaseToken: "l".repeat(64),
    fencingGeneration: 1,
    operation: "router.pppoe.active.read",
    completedAt: "2026-12-05T14:00:02.000Z",
    error: "response_limit_exceeded",
  };
  assert.equal(ConnectorOperationResultSchema.safeParse(result).success, true);
});


test("validates the lease-stripped stored session result used by usage ingestion", () => {
  const stored = {
    ok: true,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    fencingGeneration: 1,
    operation: "router.pppoe.active.read",
    completedAt: "2026-12-05T14:00:02.000Z",
    data: {
      kind: "pppoe_sessions",
      sessions: [{
        sessionKey: "*1",
        username: "subscriber-1",
        uptime: "1h2m3s",
        bytesIn: "123456",
        bytesOut: "654321",
        macAddress: "AA:BB:CC:DD:EE:FF",
        ipAddress: "192.168.60.10",
      }],
    },
  };
  assert.equal(ConnectorStoredSessionResultSchema.safeParse(stored).success, true);
  assert.equal(
    ConnectorStoredSessionResultSchema.safeParse({
      ...stored,
      leaseToken: "must-not-be-stored",
    }).success,
    false,
  );
});


test("accepts only a tenant-owned, bounded simple-queue reconciliation input", () => {
  const valid = {
    operation: "router.queue.simple.reconcile",
    input: {
      tenantId: "d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70",
      username: "subscriber-1",
      desiredQueues: [{
        name: "tenvik-fup-subscriber-1-192-168-60-10",
        target: "192.168.60.10/32",
        maxLimit: "1024k/2M",
        comment: "tenvik:fup:d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70:v2:subscriber-1:192.168.60.10/32",
      }],
    },
  };
  assert.equal(RouterOsOperationInputSchema.safeParse(valid).success, true);
  assert.equal(
    RouterOsOperationInputSchema.safeParse({
      ...valid,
      input: { ...valid.input, desiredQueues: [{ ...valid.input.desiredQueues[0], target: "192.168.60.0/24" }] },
    }).success,
    false,
  );
  assert.equal(
    RouterOsOperationInputSchema.safeParse({
      ...valid,
      input: { ...valid.input, desiredQueues: [{ ...valid.input.desiredQueues[0], comment: "foreign-owner" }] },
    }).success,
    false,
  );
  assert.equal(
    RouterOsOperationInputSchema.safeParse({
      ...valid,
      input: { ...valid.input, desiredQueues: [{ ...valid.input.desiredQueues[0], maxLimit: "unlimited" }] },
    }).success,
    false,
  );
});

test("accepts bounded simple-queue read-back only for the reconcile operation", () => {
  const result = successfulResult({
    operation: "router.queue.simple.reconcile",
    data: {
      kind: "simple_queue_reconcile",
      queues: [{
        name: "tenvik-fup-subscriber-1-192-168-60-10",
        target: "192.168.60.10/32",
        maxLimit: "1024k/2M",
        comment: "tenvik:fup:d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70:v2:subscriber-1:192.168.60.10/32",
      }],
      removed: 0,
    },
  });
  assert.equal(ConnectorOperationResultSchema.safeParse(result).success, true);
});


test("binds a queue reconciliation envelope to its validated tenant-owned input", () => {
  const tenantId = "d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70";
  const input = {
    tenantId,
    username: "subscriber-1",
    desiredQueues: [{
      name: "tenvik-fup-subscriber-1-192-168-60-10",
      target: "192.168.60.10/32",
      maxLimit: "1024k/2M",
      comment: `tenvik:fup:${tenantId}:v2:subscriber-1:192.168.60.10/32`,
    }],
  };
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(envelope({
      operation: "router.queue.simple.reconcile",
      input,
    })).success,
    true,
  );
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(envelope({
      operation: "router.queue.simple.reconcile",
      input: { ...input, tenantId: "00000000-0000-0000-0000-000000000001" },
    })).success,
    false,
  );
});

test("validates the persisted queue result without a lease token", () => {
  const stored = {
    ok: true,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    fencingGeneration: 1,
    operation: "router.queue.simple.reconcile",
    completedAt: "2026-12-05T14:00:02.000Z",
    data: {
      kind: "simple_queue_reconcile",
      queues: [{
        name: "tenvik-fup-subscriber-1-192-168-60-10",
        target: "192.168.60.10/32",
        maxLimit: "1024k/2M",
        comment: "tenvik:fup:d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70:v2:subscriber-1:192.168.60.10/32",
      }],
      removed: 0,
    },
  };
  assert.equal(ConnectorStoredQueueResultSchema.safeParse(stored).success, true);
  assert.equal(ConnectorStoredQueueResultSchema.safeParse({
    ...stored,
    leaseToken: "must-not-be-persisted",
  }).success, false);
});


test("validates bounded active-owner sets for tenant-scoped orphan cleanup", () => {
  const tenantId = "d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70";
  const input = {
    operation: "router.queue.simple.cleanup-orphans",
    input: { tenantId, activeOwnerHashes: ["AAAAAAAAAAAAAAAA", "BBBBBBBBBBBBBBBB"] },
  };
  assert.equal(RouterOsOperationInputSchema.safeParse(input).success, true);
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(envelope(input)).success,
    true,
  );
  assert.equal(
    RouterOsOperationInputSchema.safeParse({
      ...input,
      input: { tenantId, activeOwnerHashes: ["AAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAA"] },
    }).success,
    false,
  );
});

test("validates persisted orphan-cleanup result evidence", () => {
  const stored = {
    ok: true,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    fencingGeneration: 1,
    operation: "router.queue.simple.cleanup-orphans",
    completedAt: "2026-12-05T14:00:02.000Z",
    data: { kind: "simple_queue_cleanup", removed: 3, remainingOrphans: 0 },
  };
  assert.equal(ConnectorStoredQueueCleanupResultSchema.safeParse(stored).success, true);
  assert.equal(
    ConnectorStoredQueueCleanupResultSchema.safeParse({
      ...stored,
      data: { kind: "simple_queue_cleanup", removed: 3, remainingOrphans: 1 },
    }).success,
    true,
  );
});

// ---------------------------------------------------------------------------
// Connector-mediated local access accounts
// ---------------------------------------------------------------------------

const accessTenantId = "d1f4b2c7-3a80-4e71-8f21-5a6b7c8d9e0f";
const accessSubscriptionId = "e2a5c3d8-4b91-4f82-9a32-6b7c8d9e0f10";

function accessAccountInput(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: accessTenantId,
    subscriptionId: accessSubscriptionId,
    accessType: "pppoe",
    profile: {
      name: "gold-10m",
      rateLimit: "10M/10M",
      sessionTimeoutSeconds: 3600,
      sharedUsers: 1,
    },
    account: { username: "subscriber-1", state: "present" },
    ...overrides,
  };
}

function accessAccountEnvelope(overrides: Record<string, unknown> = {}) {
  return envelope({
    operation: "router.access-account.reconcile",
    input: { ...accessAccountInput(), password: "subscriber-secret" },
    ...overrides,
  });
}

test("accepts a persisted access-account desired state without a password", () => {
  assert.equal(
    RouterOsOperationInputSchema.safeParse({
      operation: "router.access-account.reconcile",
      input: accessAccountInput(),
    }).success,
    true,
  );
});

test("rejects hosts, RouterOS paths and unknown fields in an access-account operation", () => {
  for (const extra of [
    { host: "192.168.50.1" },
    { port: 8728 },
    { command: ["/system/reboot"] },
    { routerUsername: "admin" },
  ]) {
    assert.equal(
      RouterOsOperationInputSchema.safeParse({
        operation: "router.access-account.reconcile",
        input: accessAccountInput(extra),
      }).success,
      false,
      JSON.stringify(extra),
    );
  }
});

test("rejects malformed account names, profiles, rates and states", () => {
  const cases = [
    accessAccountInput({ account: { username: "has space", state: "present" } }),
    accessAccountInput({ account: { username: "ok", state: "live" } }),
    accessAccountInput({ profile: { name: "", rateLimit: "10M/10M", sessionTimeoutSeconds: 0, sharedUsers: 1 } }),
    accessAccountInput({ profile: { name: "gold", rateLimit: "10Mbps", sessionTimeoutSeconds: 0, sharedUsers: 1 } }),
    accessAccountInput({ profile: { name: "gold", rateLimit: "10M/10M", sessionTimeoutSeconds: -1, sharedUsers: 1 } }),
    accessAccountInput({ profile: { name: "gold", rateLimit: "10M/10M", sessionTimeoutSeconds: 0, sharedUsers: 0 } }),
  ];
  for (const input of cases) {
    assert.equal(
      RouterOsOperationInputSchema.safeParse({
        operation: "router.access-account.reconcile",
        input,
      }).success,
      false,
      JSON.stringify(input),
    );
  }
});

test("requires the hydrated password on a live access-account envelope", () => {
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(
      envelope({
        operation: "router.access-account.reconcile",
        input: accessAccountInput(),
      }),
    ).success,
    false,
  );
  assert.equal(ConnectorOperationEnvelopeSchema.safeParse(accessAccountEnvelope()).success, true);
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(
      accessAccountEnvelope({ input: accessAccountInput({ account: { username: "subscriber-1", state: "absent" } }) }),
    ).success,
    true,
  );
});

test("derives the account ownership marker from tenant and subscription only", () => {
  assert.equal(
    accessAccountOwnershipComment(accessTenantId, accessSubscriptionId),
    `tenvik:sub:${accessTenantId}:${accessSubscriptionId}`,
  );
});

test("accepts persisted access-account result evidence and rejects a mismatched kind", () => {
  const stored = {
    ok: true,
    protocolVersion: 1,
    operationId: "a6c0f8e4-0d5f-4f8e-8f62-2b8c0a0f4c10",
    leaseId: "b7d1a9f5-1e60-408f-9a73-3c9d1b1a5d21",
    fencingGeneration: 1,
    operation: "router.access-account.reconcile",
    completedAt: "2026-12-05T14:00:02.000Z",
    data: {
      kind: "access_account_reconcile",
      accessType: "pppoe",
      profile: {
        name: "gold-10m",
        rateLimit: "10M/10M",
        sessionTimeoutSeconds: 3600,
        sharedUsers: 1,
      },
      account: {
        username: "subscriber-1",
        disabled: false,
        comment: accessAccountOwnershipComment(accessTenantId, accessSubscriptionId),
      },
    },
  };

  assert.equal(ConnectorStoredAccessAccountResultSchema.safeParse(stored).success, true);
  assert.equal(
    ConnectorStoredAccessAccountResultSchema.safeParse({
      ...stored,
      data: { ...stored.data, kind: "pppoe_sessions", sessions: [] },
    }).success,
    false,
  );
  assert.equal(
    ConnectorOperationResultSchema.safeParse({ ...stored, leaseToken: "l".repeat(64) }).success,
    true,
  );
});


test("keeps the RADIUS shared secret out of persisted operations and requires in-memory hydration", () => {
  const tenantId = "d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70";
  const persisted = {
    operation: "router.radius.wire",
    input: {
      tenantId,
      serverIp: "192.168.50.20",
      coaPort: 3799,
      services: ["ppp", "hotspot"],
    },
  };
  assert.equal(RadiusWirePersistedOperationInputSchema.safeParse(persisted).success, true);
  assert.equal(
    RadiusWirePersistedOperationInputSchema.safeParse({
      ...persisted,
      input: { ...persisted.input, secret: "must-not-be-persisted" },
    }).success,
    false,
  );
  assert.equal(RouterOsOperationInputSchema.safeParse(persisted).success, true);
  assert.equal(
    RouterOsOperationInputSchema.safeParse({
      ...persisted,
      input: { ...persisted.input, secret: "must-not-be-persisted" },
    }).success,
    true,
  );
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(
      envelope({ operation: "router.radius.wire", input: persisted.input }),
    ).success,
    false,
  );
  assert.equal(
    ConnectorOperationEnvelopeSchema.safeParse(
      envelope({
        operation: "router.radius.wire",
        input: { ...persisted.input, secret: "hydrated-shared-secret" },
      }),
    ).success,
    true,
  );
});

test("accepts bounded RADIUS and hotspot portal wiring read-back results", () => {
  for (const [operation, kind] of [
    ["router.radius.wire", "radius_wire"],
    ["router.hotspot.portal.wire", "hotspot_portal_wire"],
  ] as const) {
    const result = successfulResult({
      operation,
      data: { kind, changes: ["RouterOS configuration applied and read back."] },
    });
    assert.equal(ConnectorOperationResultSchema.safeParse(result).success, true);
  }
  assert.equal(
    ConnectorOperationResultSchema.safeParse(
      successfulResult({
        operation: "router.radius.wire",
        data: { kind: "hotspot_portal_wire", changes: [] },
      }),
    ).success,
    false,
  );
});


test("accepts a typed HotSpot server setup operation and rejects malformed network values", () => {
  const tenantId = "d9f3c1b7-4a82-4e50-9c3d-8b6a1f2e4d70";
  const input = {
    operation: "router.hotspot.server.setup",
    input: {
      tenantId, serverName: "tenvik-hotspot", interfaceName: "bridge-hotspot",
      addressCidr: "10.20.0.1/24", poolName: "tenvik-hotspot-pool",
      poolRange: "10.20.0.10-10.20.0.254", profileName: "tenvik-hotspot",
    },
  };
  assert.equal(RouterOsOperationInputSchema.safeParse(input).success, true);
  assert.equal(ConnectorOperationEnvelopeSchema.safeParse(envelope(input)).success, true);
  assert.equal(RouterOsOperationInputSchema.safeParse({
    ...input, input: { ...input.input, addressCidr: "not-an-ip/24" },
  }).success, false);
  assert.equal(RouterOsOperationInputSchema.safeParse({
    ...input, input: { ...input.input, poolRange: "10.99.0.10-10.99.0.254" },
  }).success, false);
  assert.equal(RouterOsOperationInputSchema.safeParse({
    ...input, input: { ...input.input, poolRange: "10.20.0.200-10.20.0.10" },
  }).success, false);
  assert.equal(RouterOsOperationInputSchema.safeParse({
    ...input, input: { ...input.input, unexpectedCommand: "/system/reboot" },
  }).success, false);
});

test("accepts only matching HotSpot server setup read-back results", () => {
  const result = successfulResult({
    operation: "router.hotspot.server.setup",
    data: { kind: "hotspot_server_setup", changes: [
      { step: "HotSpot server", action: "created", detail: "tenvik-hotspot" },
      { step: "read back", action: "unchanged", detail: "configuration verified" },
    ] },
  });
  assert.equal(ConnectorOperationResultSchema.safeParse(result).success, true);
  assert.equal(ConnectorOperationResultSchema.safeParse({
    ...result, data: { kind: "hotspot_portal_wire", changes: ["wrong operation"] },
  }).success, false);
});
