/**
 * Wire contract for the private RouterOS management connector.
 *
 * This is deliberately narrower than RouterOsClient: a cloud job may name
 * one router and one fixed read operation, but it cannot supply a host,
 * port, username, password, CA, RouterOS path, or arbitrary command words.
 *
 * The connector resolves routerId against its locally provisioned router
 * bindings. Router credentials and LAN addresses therefore stay on-site.
 */

import { z } from "zod";

export const CONNECTOR_PROTOCOL_VERSION = 1 as const;
export const CONNECTOR_MAX_OPERATION_LIFETIME_MS = 30_000;
export const CONNECTOR_CLOCK_SKEW_MS = 5_000;

export const RouterOsReadOperationSchema = z.enum([
  "router.system.resource.read",
  "router.system.identity.read",
]);

export type RouterOsReadOperation = z.infer<typeof RouterOsReadOperationSchema>;

export const ConnectorOperationEnvelopeSchema = z
  .object({
    protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
    operationId: z.string().uuid(),
    leaseId: z.string().uuid(),
    leaseToken: z.string().min(32).max(256),
    fencingGeneration: z.number().int().positive(),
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
]);

export const ConnectorOperationResultSchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
      operationId: z.string().uuid(),
      leaseId: z.string().uuid(),
      fencingGeneration: z.number().int().positive(),
      operation: RouterOsReadOperationSchema,
      completedAt: z.string().datetime({ offset: true }),
      data: z.discriminatedUnion("kind", [
        z.object({
          kind: z.literal("system_resource"),
          attributes: z.record(z.string()).max(128),
        }).strict(),
        z.object({
          kind: z.literal("system_identity"),
          name: z.string().min(1).max(255),
        }).strict(),
      ]),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
      operationId: z.string().uuid(),
      leaseId: z.string().uuid(),
      fencingGeneration: z.number().int().positive(),
      operation: RouterOsReadOperationSchema,
      completedAt: z.string().datetime({ offset: true }),
      error: ConnectorOperationErrorSchema,
    })
    .strict(),
]);

export type ConnectorOperationResult = z.infer<
  typeof ConnectorOperationResultSchema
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
