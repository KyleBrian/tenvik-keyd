import { createHash, randomBytes } from "node:crypto";
import { json } from "@/lib/http";
import { readCredential } from "@/lib/credentials";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  readNetworkConnectorBearer,
  withNetworkConnector,
} from "@/lib/network/connector/auth";
import {
  CONNECTOR_PROTOCOL_VERSION,
  RouterOsOperationInputSchema,
} from "@/lib/network/connector/protocol";

export const dynamic = "force-dynamic";

const LEASE_SECONDS = 30;

interface ClaimedOperation {
  id: string;
  nas_device_id: string;
  operation: "router.system.resource.read" | "router.system.identity.read" | "router.pppoe.active.read" | "router.hotspot.active.read" | "router.queue.simple.reconcile" | "router.queue.simple.cleanup-orphans" | "router.access-account.reconcile" | "router.radius.wire" | "router.hotspot.portal.wire" | "router.hotspot.server.setup";
  lease_id: string;
  fencing_generation: bigint;
  lease_expires_at: Date;
  input: unknown;
}

function hashLeaseToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Return at most one short-lived, fenced, typed RouterOS operation.
 * Claiming is atomic: concurrent polls use FOR UPDATE SKIP LOCKED, and a
 * lease token hash is persisted instead of the bearer value returned here.
 */
export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general, {});
  if (limited) return limited;

  const token = readNetworkConnectorBearer(request);
  if (!token) return json({ error: "unauthorised" }, { status: 401 });

  const response = await withNetworkConnector(token, async (tx, connector) => {
    const now = new Date();
    const heartbeat = await tx.networkConnector.updateMany({
      where: {
        id: connector.id,
        tenantId: connector.tenantId,
        status: { not: "revoked" },
        revokedAt: null,
        tokenExpiresAt: { gt: now },
      },
      data: { status: "online", lastSeenAt: now, lastError: null },
    });
    if (heartbeat.count !== 1) return null;

    // Expired leases are made available for retry with a new fencing
    // generation. Exhausted or expired operations become terminal.
    await tx.$executeRaw`
      UPDATE public.network_connector_operations
         SET status = 'failed',
             error_code = CASE
               WHEN expires_at <= NOW() THEN 'operation_expired'
               ELSE 'attempts_exhausted'
             END,
             completed_at = NOW(),
             lease_id = NULL,
             lease_token_hash = NULL,
             lease_expires_at = NULL
       WHERE tenant_id = ${connector.tenantId}::uuid
         AND connector_id = ${connector.id}::uuid
         AND (
           (status = 'pending' AND (expires_at <= NOW() OR attempts >= max_attempts))
           OR
           (status = 'leased' AND lease_expires_at <= NOW() AND attempts >= max_attempts)
         )
    `;

    await tx.$executeRaw`
      UPDATE public.network_connector_operations
         SET status = 'pending',
             available_at = NOW(),
             lease_id = NULL,
             lease_token_hash = NULL,
             lease_expires_at = NULL
       WHERE tenant_id = ${connector.tenantId}::uuid
         AND connector_id = ${connector.id}::uuid
         AND status = 'leased'
         AND lease_expires_at <= NOW()
         AND attempts < max_attempts
         AND expires_at > NOW()
    `;

    const issuedAt = new Date().toISOString();
    const leaseToken = randomBytes(32).toString("base64url");
    const leaseTokenHash = hashLeaseToken(leaseToken);

    const claimed = await tx.$queryRaw<ClaimedOperation[]>`
      UPDATE public.network_connector_operations
         SET status = 'leased',
             attempts = attempts + 1,
             lease_id = gen_random_uuid(),
             lease_token_hash = ${leaseTokenHash},
             lease_expires_at = LEAST(expires_at, NOW() + (${LEASE_SECONDS} * INTERVAL '1 second')),
             fencing_generation = fencing_generation + 1,
             started_at = COALESCE(started_at, NOW())
       WHERE id = (
         SELECT operation_row.id
           FROM public.network_connector_operations AS operation_row
           JOIN public.router_connector_bindings AS binding
             ON binding.tenant_id = operation_row.tenant_id
            AND binding.connector_id = operation_row.connector_id
            AND binding.nas_device_id = operation_row.nas_device_id
          WHERE operation_row.tenant_id = ${connector.tenantId}::uuid
            AND operation_row.connector_id = ${connector.id}::uuid
            AND operation_row.status = 'pending'
            AND operation_row.available_at <= NOW()
            AND operation_row.expires_at > NOW() + INTERVAL '1 second'
            AND operation_row.attempts < operation_row.max_attempts
            AND operation_row.operation IN (
              'router.system.resource.read',
              'router.system.identity.read',
              'router.pppoe.active.read',
              'router.hotspot.active.read',
              'router.queue.simple.reconcile',
              'router.queue.simple.cleanup-orphans',
              'router.access-account.reconcile',
              'router.radius.wire',
              'router.hotspot.portal.wire',
              'router.hotspot.server.setup'
            )
          ORDER BY operation_row.available_at, operation_row.created_at
          FOR UPDATE OF operation_row SKIP LOCKED
          LIMIT 1
       )
      RETURNING id, nas_device_id, operation, input, lease_id,
                fencing_generation, lease_expires_at
    `;

    const operation = claimed[0];
    if (!operation) {
      return {
        operation: null,
        serverTime: now.toISOString(),
        pollAfterSeconds: 5,
      };
    }

    const fencingGeneration = Number(operation.fencing_generation);
    if (!Number.isSafeInteger(fencingGeneration) || fencingGeneration <= 0) {
      throw new Error("connector_fencing_generation_out_of_range");
    }
    const parsedInput = RouterOsOperationInputSchema.safeParse({
      operation: operation.operation,
      input: operation.input,
    });
    const inputTenantId =
      parsedInput.success && "tenantId" in parsedInput.data.input
        ? parsedInput.data.input.tenantId
        : undefined;

    // A leased operation the cloud will not execute is failed with a safe
    // code instead of being handed to the connector half-validated.
    const failLease = async (errorCode: string) => {
      await tx.networkConnectorOperation.updateMany({
        where: {
          id: operation.id,
          tenantId: connector.tenantId,
          connectorId: connector.id,
          status: "leased",
          fencingGeneration: operation.fencing_generation,
        },
        data: {
          status: "failed",
          errorCode,
          completedAt: new Date(),
          leaseId: null,
          leaseTokenHash: null,
          leaseExpiresAt: null,
        },
      });
      return {
        operation: null,
        serverTime: issuedAt,
        pollAfterSeconds: 1,
      };
    };

    if (!parsedInput.success || (inputTenantId !== undefined && inputTenantId !== connector.tenantId)) {
      return await failLease("invalid_operation_input");
    }

    let envelopeInput: unknown = parsedInput.data.input;

    if (parsedInput.data.operation === "router.radius.wire") {
      const desired = parsedInput.data.input;
      const persisted = operation.input as Record<string, unknown>;
      if (persisted !== null && typeof persisted === "object" && "secret" in persisted) {
        return await failLease("invalid_operation_input");
      }

      const nasDevice = await tx.nasDevice.findFirst({
        where: { id: operation.nas_device_id, tenantId: connector.tenantId },
        select: { radiusSecret: true },
      });
      let secret: string | null = null;
      if (nasDevice?.radiusSecret) {
        try {
          secret = readCredential(
            connector.tenantId,
            "radius_secret",
            nasDevice.radiusSecret,
          );
        } catch {
          secret = null;
        }
      }
      if (!secret) return await failLease("radius_secret_unavailable");
      envelopeInput = { ...desired, secret };
    }

    if (parsedInput.data.operation === "router.access-account.reconcile") {
      const desired = parsedInput.data.input;

      // The operation row is not allowed to carry a subscriber secret. If a
      // password was persisted by any writer, refuse to execute the lease
      // rather than forwarding a stored credential from the wrong place.
      const persisted = operation.input as Record<string, unknown>;
      if (persisted !== null && typeof persisted === "object" && "password" in persisted) {
        return await failLease("invalid_operation_input");
      }

      // Only a live account needs the secret. Suspending or removing an
      // account must never depend on the password still being readable —
      // that is exactly the case where an operator needs the switch-off to
      // work.
      if (desired.account.state === "present") {
        const subscription = await tx.subscription.findFirst({
          where: { id: desired.subscriptionId, tenantId: connector.tenantId },
          select: { radiusPassword: true },
        });

        let password: string | null = null;
        if (subscription?.radiusPassword) {
          try {
            password = readCredential(
              connector.tenantId,
              "radius_password",
              subscription.radiusPassword,
            );
          } catch {
            // A credential written with another key cannot be sent.
            password = null;
          }
        }

        // No password means nothing the connector can write that would let
        // the subscriber dial in. Fail the operation instead of sending a
        // blank secret to the router.
        if (!password) return await failLease("subscriber_password_unavailable");

        envelopeInput = { ...desired, password };
      }
    }

    return {
      operation: {
        protocolVersion: CONNECTOR_PROTOCOL_VERSION,
        operationId: operation.id,
        leaseId: operation.lease_id,
        leaseToken,
        fencingGeneration,
        routerId: operation.nas_device_id,
        operation: operation.operation,
        input: envelopeInput,
        issuedAt,
        expiresAt: operation.lease_expires_at.toISOString(),
      },
      serverTime: issuedAt,
      pollAfterSeconds: 1,
    };
  });

  if (!response) return json({ error: "unauthorised" }, { status: 401 });
  return json(response);
}
