/**
 * Wire contract for the private RouterOS management connector.
 *
 * A cloud job may name one router and one fixed read operation, but it
 * cannot supply a host, port, username, password, CA, RouterOS path, or
 * arbitrary command words. The connector resolves routerId against its
 * locally provisioned router bindings, keeping LAN addresses and router
 * credentials on-site.
 */

import { isIP } from "node:net";
import { z } from "zod";

export const CONNECTOR_PROTOCOL_VERSION = 1 as const;
export const CONNECTOR_MAX_OPERATION_LIFETIME_MS = 30_000;
export const CONNECTOR_CLOCK_SKEW_MS = 5_000;

export const RouterOsOperationSchema = z.enum([
  "router.system.resource.read",
  "router.system.identity.read",
  "router.pppoe.active.read",
  "router.hotspot.active.read",
  "router.queue.simple.reconcile",
  "router.queue.simple.cleanup-orphans",
  "router.access-account.reconcile",
  "router.radius.wire",
  "router.hotspot.portal.wire",
  "router.hotspot.server.setup",
]);

/**
 * The state a subscriber's local access account should be in.
 *
 * `present` means the account exists and can authenticate, `disabled`
 * means it exists but is switched off, and `absent` means no
 * Tenvik-owned account should remain on the router.
 */
export const AccessAccountStateSchema = z.enum(["present", "disabled", "absent"]);
export const AccessAccountTypeSchema = z.enum(["pppoe", "hotspot"]);

/**
 * The persisted desired state of one subscriber's local RouterOS account.
 *
 * A password is deliberately not part of this object. It is added to the
 * operation envelope in memory by the poll endpoint, after the subscription
 * row has been read and the stored credential decrypted, so the operation
 * table never holds a subscriber secret.
 */
/** The plan profile the subscriber's account points at. */
const AccessProfileDesiredSchema = z
  .object({
    name: z.string().min(1).max(64).regex(/^[A-Za-z0-9 ._:-]+$/),
    rateLimit: z
      .string()
      .max(32)
      .regex(/^(?:0|[1-9]\d{0,5})(?:k|M)\/(?:0|[1-9]\d{0,5})(?:k|M)$/),
    sessionTimeoutSeconds: z.number().int().min(0).max(86_400),
    sharedUsers: z.number().int().min(1).max(64),
  })
  .strict();

const AccessAccountDesiredSchema = z
  .object({
    username: z.string().min(1).max(128).regex(/^[A-Za-z0-9@._+-]+$/),
    state: AccessAccountStateSchema,
  })
  .strict();

const AccessAccountInputFields = {
  tenantId: z.string().uuid(),
  subscriptionId: z.string().uuid(),
  accessType: AccessAccountTypeSchema,
  // Required to create or disable an account; omitted for a pure removal.
  profile: AccessProfileDesiredSchema.optional(),
  account: AccessAccountDesiredSchema,
} as const;

export const AccessAccountOperationInputSchema = z
  .object(AccessAccountInputFields)
  .strict();

export type AccessAccountOperationInput = z.infer<
  typeof AccessAccountOperationInputSchema
>;

const RadiusWireInputFields = {
  tenantId: z.string().uuid(),
  serverIp: z.string().min(1).max(64),
  coaPort: z.number().int().min(1).max(65535),
  services: z.array(z.enum(["ppp", "hotspot"])).min(1).max(2),
} as const;

/** Persisted operation input deliberately excludes the encrypted NAS secret. */
export const RadiusWirePersistedOperationInputSchema = z.object({
  operation: z.literal("router.radius.wire"),
  input: z.object(RadiusWireInputFields).strict(),
}).strict();

/** In-memory connector envelope after the cloud hydrates the secret. */
export const RadiusWireOperationInputSchema = z.object({
  operation: z.literal("router.radius.wire"),
  input: z.object({
    ...RadiusWireInputFields,
    secret: z.string().min(1).max(256),
  }).strict(),
}).strict();

export type RadiusWireOperationInput = z.infer<typeof RadiusWireOperationInputSchema>;
export type RadiusWirePersistedOperationInput = z.infer<typeof RadiusWirePersistedOperationInputSchema>;

const HotspotServerSetupInputFields = {
  tenantId: z.string().uuid(),
  serverName: z.string().min(1).max(48).regex(/^[A-Za-z0-9._-]+$/),
  interfaceName: z.string().min(1).max(48).regex(/^[A-Za-z0-9._-]+$/),
  addressCidr: z.string().regex(/^(?:\d{1,3}\.){3}\d{1,3}\/24$/).refine((value) => {
    const [address, prefix] = value.split("/");
    return prefix === "24" && isIP(address ?? "") === 4;
  }),
  poolName: z.string().min(1).max(48).regex(/^[A-Za-z0-9._-]+$/),
  poolRange: z.string().regex(/^(?:\d{1,3}\.){3}\d{1,3}-(?:\d{1,3}\.){3}\d{1,3}$/).refine((value) => {
    const [start, end, extra] = value.split("-");
    return extra === undefined && isIP(start ?? "") === 4 && isIP(end ?? "") === 4;
  }),
  profileName: z.string().min(1).max(48).regex(/^[A-Za-z0-9._-]+$/),
} as const;

function validateHotspotServerSetupSubnet(
  input: { addressCidr: string; poolRange: string },
  context: z.RefinementCtx,
) {
  const gateway = input.addressCidr.split("/")[0] ?? "";
  const [start, end] = input.poolRange.split("-");
  const network = gateway.split(".").slice(0, 3).join(".");
  const startNetwork = (start ?? "").split(".").slice(0, 3).join(".");
  const endNetwork = (end ?? "").split(".").slice(0, 3).join(".");
  const octets = (value: string) => value.split(".").map(Number);
  const toNumber = (value: string) => octets(value).reduce((total, octet) => total * 256 + octet, 0);
  if (startNetwork !== network || endNetwork !== network ||
      !start || !end || toNumber(start) > toNumber(end)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["poolRange"],
      message: "Customer range must be ordered and inside the gateway /24 subnet.",
    });
  }
}

export const HotspotServerSetupOperationInputSchema = z.object({
  operation: z.literal("router.hotspot.server.setup"),
  input: z.object(HotspotServerSetupInputFields).strict().superRefine(validateHotspotServerSetupSubnet),
}).strict();

export type HotspotServerSetupOperationInput = z.infer<typeof HotspotServerSetupOperationInputSchema>;

export const HotspotPortalWireOperationInputSchema = z.object({
  operation: z.literal("router.hotspot.portal.wire"),
  input: z
    .object({
      tenantId: z.string().uuid(),
      portalUrl: z.string().url(),
      walledGardenHosts: z.array(z.string().min(1).max(256)).max(16),
    })
    .strict(),
}).strict();

export type HotspotPortalWireOperationInput = z.infer<
  typeof HotspotPortalWireOperationInputSchema
>;

/**
 * The exact ownership marker the connector requires before it changes or
 * removes a local account. It is derived from the two identifiers a cloud
 * caller cannot forge independently, and never from the username.
 */
export function accessAccountOwnershipComment(
  tenantId: string,
  subscriptionId: string,
): string {
  return `tenvik:sub:${tenantId}:${subscriptionId}`;
}

export const RouterOsReadOperationSchema = RouterOsOperationSchema;

export type RouterOsReadOperation = z.infer<typeof RouterOsReadOperationSchema>;
export type RouterOsOperation = z.infer<typeof RouterOsOperationSchema>;

const SimpleQueueDesiredSchema = z.object({
  name: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/),
  target: z.string().max(64).refine((value) => {
    const [address, prefix, extra] = value.split("/");
    const version = isIP(address ?? "");
    return extra === undefined && ((version === 4 && prefix === "32") || (version === 6 && prefix === "128"));
  }, "Target must be one IPv4 /32 or IPv6 /128 host."),
  maxLimit: z.string().regex(/^(?:0|[1-9]\d{0,5})(?:k|M)\/(?:0|[1-9]\d{0,5})(?:k|M)$/),
  comment: z.string().min(1).max(256),
}).strict();

export const RouterOsOperationInputSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("router.system.resource.read"),
    input: z.object({}).strict(),
  }).strict(),
  z.object({
    operation: z.literal("router.system.identity.read"),
    input: z.object({}).strict(),
  }).strict(),
  z.object({
    operation: z.literal("router.pppoe.active.read"),
    input: z.object({}).strict(),
  }).strict(),
  z.object({
    operation: z.literal("router.hotspot.active.read"),
    input: z.object({}).strict(),
  }).strict(),
  z.object({
    operation: z.literal("router.queue.simple.cleanup-orphans"),
    input: z.object({
      tenantId: z.string().uuid(),
      activeOwnerHashes: z.array(z.string().regex(/^[A-Za-z0-9_-]{16}$/)).max(6000),
    }).strict().superRefine((input, context) => {
      if (new Set(input.activeOwnerHashes).size !== input.activeOwnerHashes.length) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["activeOwnerHashes"],
          message: "Active subscriber owner hashes must be unique.",
        });
      }
    }),
  }).strict(),
  z.object({
    operation: z.literal("router.access-account.reconcile"),
    input: z
      .object({
        ...AccessAccountInputFields,
        // Added in memory by the poll endpoint for `present`; never stored.
        password: z
          .string()
          .min(1)
          .max(128)
          .refine(
            (value) => !/[\u0000-\u001f\u007f]/.test(value),
            "A subscriber password must not contain control characters.",
          )
          .optional(),
      })
      .strict(),
  }).strict(),
  z.object({
    operation: z.literal("router.radius.wire"),
    input: z
      .object({
        tenantId: z.string().uuid(),
        serverIp: z.string().min(1).max(64),
        secret: z.string().min(1).max(256).optional(),
        coaPort: z.number().int().min(1).max(65535),
        services: z.array(z.enum(["ppp", "hotspot"])).min(1).max(2),
      })
      .strict(),
  }).strict(),
  z.object({
    operation: z.literal("router.hotspot.server.setup"),
    input: z.object(HotspotServerSetupInputFields).strict().superRefine(validateHotspotServerSetupSubnet),
  }).strict(),
  z.object({
    operation: z.literal("router.hotspot.portal.wire"),
    input: z
      .object({
        tenantId: z.string().uuid(),
        portalUrl: z.string().url(),
        walledGardenHosts: z.array(z.string().min(1).max(256)).max(16),
      })
      .strict(),
  }).strict(),
  z.object({
    operation: z.literal("router.queue.simple.reconcile"),
    input: z.object({
      tenantId: z.string().uuid(),
      username: z.string().min(1).max(128),
      desiredQueues: z.array(SimpleQueueDesiredSchema).max(10),
    }).strict().superRefine((input, context) => {
      const prefix = `tenvik:fup:${input.tenantId}:v2:${encodeURIComponent(input.username)}:`;
      const names = new Set<string>();
      const targets = new Set<string>();
      const comments = new Set<string>();
      input.desiredQueues.forEach((queue, index) => {
        if (!queue.comment.startsWith(prefix) || !queue.comment.endsWith(queue.target)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["desiredQueues", index, "comment"],
            message: "Queue comment must carry the exact tenant, subscriber and target ownership marker.",
          });
        }
        for (const [set, value, label] of [
          [names, queue.name, "name"],
          [targets, queue.target, "target"],
          [comments, queue.comment, "comment"],
        ] as const) {
          if (set.has(value)) {
            context.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["desiredQueues", index, label],
              message: `Duplicate queue ${label}.`,
            });
          }
          set.add(value);
        }
      });
    }),
  }).strict(),
]);

export type RouterOsOperationInput = z.infer<typeof RouterOsOperationInputSchema>;

export const ConnectorOperationEnvelopeSchema = z
  .object({
    protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
    operationId: z.string().uuid(),
    leaseId: z.string().uuid(),
    leaseToken: z.string().min(32).max(256),
    fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    routerId: z.string().uuid(),
    operation: RouterOsOperationSchema,
    input: z.unknown(),
    issuedAt: z.string().datetime({ offset: true }),
    expiresAt: z.string().datetime({ offset: true }),
  })
  .strict()
  .superRefine((envelope, context) => {
    const parsed = RouterOsOperationInputSchema.safeParse({
      operation: envelope.operation,
      input: envelope.input,
    });
    if (!parsed.success) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["input"],
        message: "Operation input does not match the fixed operation contract.",
      });
      return;
    }

    // The connector cannot create or re-enable a local login without the
    // subscriber's password. It is hydrated in memory by the poll endpoint
    // and must never reach the persisted operation row.
    if (parsed.data.operation === "router.radius.wire" && !parsed.data.input.secret) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["input", "secret"],
        message: "RADIUS shared secret must be hydrated in memory before execution.",
      });
    }

    if (parsed.data.operation === "router.access-account.reconcile") {
      const desired = parsed.data.input;
      if (desired.account.state === "present" && !desired.profile) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["input", "profile"],
          message: "Creating or re-enabling an account requires the plan profile.",
        });
      }
      if (desired.account.state === "present" && !desired.password) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["input", "password"],
          message: "An access-account reconcile for a live account requires the subscriber password.",
        });
      }
    }
  });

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
  "queue_conflict",
  "queue_readback_mismatch",
  "access_account_conflict",
  "access_account_readback_mismatch",
  "access_account_profile_missing",
  "wiring_readback_mismatch",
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

const SimpleQueueReadbackSchema = z.object({
  name: z.string().min(1).max(64),
  target: z.string().max(64),
  maxLimit: z.string().max(32),
  comment: z.string().min(1).max(256),
}).strict();

const SimpleQueueReconcileDataSchema = z.object({
  kind: z.literal("simple_queue_reconcile"),
  queues: z.array(SimpleQueueReadbackSchema).max(10),
  removed: z.number().int().min(0).max(256),
}).strict();

const SimpleQueueCleanupDataSchema = z.object({
  kind: z.literal("simple_queue_cleanup"),
  removed: z.number().int().min(0).max(256),
  remainingOrphans: z.number().int().min(0).max(256),
}).strict();

/**
 * The RouterOS row the connector read back after reconciling one access
 * account. `account` is null only when the desired state was `absent` and
 * no Tenvik-owned row remained.
 */
const AccessProfileReadbackSchema = z.object({
  name: z.string().min(1).max(64),
  rateLimit: z.string().min(1).max(32),
  sessionTimeoutSeconds: z.number().int().min(0).max(86_400),
  sharedUsers: z.number().int().min(1).max(64),
}).strict();

const AccessAccountReadbackSchema = z.object({
  username: z.string().min(1).max(128),
  disabled: z.boolean(),
  comment: z.string().min(1).max(256),
}).strict();

const AccessAccountReconcileDataSchema = z.object({
  kind: z.literal("access_account_reconcile"),
  accessType: AccessAccountTypeSchema,
  profile: AccessProfileReadbackSchema.nullable(),
  account: AccessAccountReadbackSchema.nullable(),
}).strict();

const WiringChangesDataSchema = z.object({
  changes: z.array(z.string().min(1).max(512)).max(64),
}).strict();

const RadiusWireDataSchema = WiringChangesDataSchema.extend({
  kind: z.literal("radius_wire"),
}).strict();

const HotspotPortalWireDataSchema = WiringChangesDataSchema.extend({
  kind: z.literal("hotspot_portal_wire"),
}).strict();

const HotspotServerSetupDataSchema = z.object({
  kind: z.literal("hotspot_server_setup"),
  changes: z.array(z.object({
    step: z.string().min(1).max(128),
    action: z.enum(["created", "updated", "unchanged", "failed"]),
    detail: z.string().max(512).nullable().optional(),
  }).strict()).max(64),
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
          SimpleQueueReconcileDataSchema,
          SimpleQueueCleanupDataSchema,
          AccessAccountReconcileDataSchema,
          RadiusWireDataSchema,
          HotspotPortalWireDataSchema,
          HotspotServerSetupDataSchema,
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
            : result.operation === "router.hotspot.active.read"
              ? "hotspot_sessions"
              : result.operation === "router.queue.simple.reconcile"
                ? "simple_queue_reconcile"
                : result.operation === "router.queue.simple.cleanup-orphans"
                  ? "simple_queue_cleanup"
                  : result.operation === "router.radius.wire"
                    ? "radius_wire"
                    : result.operation === "router.hotspot.portal.wire"
                      ? "hotspot_portal_wire"
                      : result.operation === "router.hotspot.server.setup"
                        ? "hotspot_server_setup"
                        : "access_account_reconcile";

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

export const ConnectorStoredQueueResultSchema = z.object({
  ok: z.literal(true),
  protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
  operationId: z.string().uuid(),
  leaseId: z.string().uuid(),
  fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  operation: z.literal("router.queue.simple.reconcile"),
  completedAt: z.string().datetime({ offset: true }),
  data: SimpleQueueReconcileDataSchema,
}).strict();

export type ConnectorStoredQueueResult = z.infer<
  typeof ConnectorStoredQueueResultSchema
>;

export const ConnectorStoredQueueCleanupResultSchema = z.object({
  ok: z.literal(true),
  protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
  operationId: z.string().uuid(),
  leaseId: z.string().uuid(),
  fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  operation: z.literal("router.queue.simple.cleanup-orphans"),
  completedAt: z.string().datetime({ offset: true }),
  data: SimpleQueueCleanupDataSchema,
}).strict();

export type ConnectorStoredQueueCleanupResult = z.infer<
  typeof ConnectorStoredQueueCleanupResultSchema
>;

export const ConnectorStoredAccessAccountResultSchema = z.object({
  ok: z.literal(true),
  protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
  operationId: z.string().uuid(),
  leaseId: z.string().uuid(),
  fencingGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  operation: z.literal("router.access-account.reconcile"),
  completedAt: z.string().datetime({ offset: true }),
  data: AccessAccountReconcileDataSchema,
}).strict();

export type ConnectorStoredAccessAccountResult = z.infer<
  typeof ConnectorStoredAccessAccountResultSchema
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
