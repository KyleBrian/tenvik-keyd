/**
 * Wire contract for the private RouterOS management connector.
 *
 * A cloud job may name one router and one fixed read operation, but it
 * cannot supply a host, port, username, password, CA, RouterOS path, or
 * arbitrary command words. The connector resolves routerId against its
 * locally provisioned router bindings, keeping LAN addresses and router
 * credentials on-site.
 */

import { z } from "zod";

export const CONNECTOR_PROTOCOL_VERSION = 1 as const;
export const CONNECTOR_MAX_OPERATION_LIFETIME_MS = 30_000;
export const CONNECTOR_CLOCK_SKEW_MS = 5_000;

export const RouterOsReadOperationSchema = z.enum([
  "router.system.resource.read",
  "router.system.identity.read",
  "router.pppoe.active.read",
  "router.hotspot.active.read",
]);

export type RouterOsReadOperation = z.infer<typeof RouterOsReadOperationSchema>;

export const ConnectorOperationEnvelopeSchema = z
  .object({
    protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
    operationId: z.string().uuid(),
    leaseId: z.string().uuid(),
    leaseToken: z.string().min(32).max(256),
    fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    routerId: z.string().uuid(),
    operation: RouterOsReadOperationSchema,
    issuedAt: z.string().datetime({ offset: true }),
    expiresAt: z.string().datetime({ offset: true }),
  })
  .strict();

export type ConnectorOperationEnvelope = z.infer<
  typeof ConnectorOperationEnvelopeSchema
>;

export const ConnectorOperationErrorSchema = z.enum([
  "operation_expired",
  "lease_invalid",
  "router_not_bound",
  "router_unavailable",
  "authentication_failed",
  "unsupported_operation",
  "internal_error",
  "response_limit_exceeded",
]);

const RouterOsResourceAttributeSchema = z.enum([
  "uptime",
  "version",
  "build-time",
  "factory-software",
  "free-memory",
  "total-memory",
  "cpu",
  "cpu-count",
  "cpu-frequency",
  "cpu-load",
  "free-hdd-space",
  "total-hdd-space",
  "architecture-name",
  "board-name",
  "platform",
]);

const SystemResourceDataSchema = z
  .object({
    kind: z.literal("system_resource"),
    attributes: z
      .record(RouterOsResourceAttributeSchema, z.string().max(512))
      .refine((attributes) => Object.keys(attributes).length <= 32),
  })
  .strict();

const SystemIdentityDataSchema = z
  .object({
    kind: z.literal("system_identity"),
    name: z.string().min(1).max(255),
  })
  .strict();

const RouterActiveSessionSchema = z.object({
  sessionKey: z.string().min(1).max(128),
  username: z.string().min(1).max(128),
  uptime: z.string().min(1).max(64),
  bytesIn: z.string().regex(/^\d+$/).max(32),
  bytesOut: z.string().regex(/^\d+$/).max(32),
  macAddress: z.string().max(64).nullable(),
  ipAddress: z.string().max(64).nullable(),
}).strict();

const PppoeSessionsDataSchema = z.object({
  kind: z.literal("pppoe_sessions"),
  sessions: z.array(RouterActiveSessionSchema).max(100),
}).strict();

const HotspotSessionsDataSchema = z.object({
  kind: z.literal("hotspot_sessions"),
  sessions: z.array(RouterActiveSessionSchema).max(100),
}).strict();

export const ConnectorOperationResultSchema = z
  .discriminatedUnion("ok", [
    z
      .object({
        ok: z.literal(true),
        protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
        operationId: z.string().uuid(),
        leaseId: z.string().uuid(),
        leaseToken: z.string().min(32).max(256),
        fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        operation: RouterOsReadOperationSchema,
        completedAt: z.string().datetime({ offset: true }),
        data: z.discriminatedUnion("kind", [
          SystemResourceDataSchema,
          SystemIdentityDataSchema,
          PppoeSessionsDataSchema,
          HotspotSessionsDataSchema,
        ]),
      })
      .strict(),
    z
      .object({
        ok: z.literal(false),
        protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
        operationId: z.string().uuid(),
        leaseId: z.string().uuid(),
        leaseToken: z.string().min(32).max(256),
        fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        operation: RouterOsReadOperationSchema,
        completedAt: z.string().datetime({ offset: true }),
        error: ConnectorOperationErrorSchema,
      })
      .strict(),
  ])
  .superRefine((result, context) => {
    if (!result.ok) return;

    const expectedKind =
      result.operation === "router.system.resource.read"
        ? "system_resource"
        : result.operation === "router.system.identity.read"
          ? "system_identity"
          : result.operation === "router.pppoe.active.read"
            ? "pppoe_sessions"
            : "hotspot_sessions";

    if (result.data.kind !== expectedKind) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["data", "kind"],
        message: "The result data kind does not match the requested operation.",
      });
    }
  });

export type ConnectorOperationResult = z.infer<
  typeof ConnectorOperationResultSchema
>;

/**
 * The cloud deliberately strips the one-time lease token before storing an
 * accepted result. Usage ingestion validates this persisted form rather than
 * attempting to parse it with the connector's submission schema.
 */
export const ConnectorStoredSessionResultSchema = z
  .object({
    ok: z.literal(true),
    protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
    operationId: z.string().uuid(),
    leaseId: z.string().uuid(),
    fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    operation: z.enum([
      "router.pppoe.active.read",
      "router.hotspot.active.read",
    ]),
    completedAt: z.string().datetime({ offset: true }),
    data: z.discriminatedUnion("kind", [
      PppoeSessionsDataSchema,
      HotspotSessionsDataSchema,
    ]),
  })
  .strict()
  .superRefine((result, context) => {
    const expectedKind =
      result.operation === "router.pppoe.active.read"
        ? "pppoe_sessions"
        : "hotspot_sessions";
    if (result.data.kind !== expectedKind) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["data", "kind"],
        message: "Stored session result data does not match its operation.",
      });
    }
  });

export type ConnectorStoredSessionResult = z.infer<
  typeof ConnectorStoredSessionResultSchema
>;

/**
 * Reject stale work, excessive execution windows and implausibly future
 * issue times. The server still validates lease ownership/fencing when
 * accepting a result; this local check is not an authorization substitute.
 */
export function isConnectorOperationFresh(
  envelope: ConnectorOperationEnvelope,
  now: Date = new Date(),
): boolean {
  const issuedAt = Date.parse(envelope.issuedAt);
  const expiresAt = Date.parse(envelope.expiresAt);
  const currentTime = now.getTime();

  if (
    !Number.isFinite(issuedAt) ||
    !Number.isFinite(expiresAt) ||
    !Number.isFinite(currentTime)
  ) {
    return false;
  }

  return (
    issuedAt <= currentTime + CONNECTOR_CLOCK_SKEW_MS &&
    expiresAt > currentTime &&
    expiresAt > issuedAt &&
    expiresAt - issuedAt <= CONNECTOR_MAX_OPERATION_LIFETIME_MS
  );
}

export const ConnectorHeartbeatResponseSchema = z.object({
  connectorId: z.string().uuid(),
  status: z.literal("online"),
  serverTime: z.string().datetime({ offset: true }),
  pollAfterSeconds: z.number().int().min(1).max(30),
}).strict();

export const ConnectorPollResponseSchema = z.object({
  operation: ConnectorOperationEnvelopeSchema.nullable(),
  serverTime: z.string().datetime({ offset: true }),
  pollAfterSeconds: z.number().int().min(1).max(30),
}).strict();

export type ConnectorHeartbeatResponse = z.infer<typeof ConnectorHeartbeatResponseSchema>;
export type ConnectorPollResponse = z.infer<typeof ConnectorPollResponseSchema>;
