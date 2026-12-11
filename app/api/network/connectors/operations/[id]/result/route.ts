import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  readNetworkConnectorBearer,
  withNetworkConnector,
} from "@/lib/network/connector/auth";
import { ConnectorOperationResultSchema } from "@/lib/network/connector/protocol";

export const dynamic = "force-dynamic";

const OperationId = z.string().uuid();
const MAX_RESULT_BYTES = 128 * 1024;
const CLOCK_SKEW_MS = 5_000;

/**
 * Accept exactly one result for the currently active lease.
 *
 * The lease bearer is verified by hash and deliberately removed before the
 * result is persisted. A conditional update is the single-use gate: the
 * lease, generation, connector, operation and expiry must all match.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const limited = await limit(request, BUDGETS.general, {});
  if (limited) return limited;

  const token = readNetworkConnectorBearer(request);
  if (!token) return json({ error: "unauthorised" }, { status: 401 });

  const { id } = await context.params;
  if (!OperationId.safeParse(id).success) {
    return json({ error: "invalid_operation_id" }, { status: 400 });
  }

  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_RESULT_BYTES) {
    return json({ error: "result_payload_too_large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = ConnectorOperationResultSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_result" }, { status: 400 });
  }

  const result = parsed.data;
  if (result.operationId !== id) {
    return json({ error: "operation_id_mismatch" }, { status: 400 });
  }

  const completedAt = Date.parse(result.completedAt);
  if (!Number.isFinite(completedAt) || completedAt > Date.now() + CLOCK_SKEW_MS) {
    return json({ error: "invalid_completion_time" }, { status: 400 });
  }

  const leaseTokenHash = createHash("sha256")
    .update(result.leaseToken)
    .digest("hex");

  // Never persist the lease credential alongside the operation result.
  const { leaseToken: _leaseToken, ...storedResult } = result;
  const now = new Date();
  const nextStatus = result.ok ? "succeeded" : "failed";

  const accepted = await withNetworkConnector(token, async (tx, connector) => {
    const updated = await tx.networkConnectorOperation.updateMany({
      where: {
        id,
        tenantId: connector.tenantId,
        connectorId: connector.id,
        status: "leased",
        operation: result.operation,
        leaseId: result.leaseId,
        leaseTokenHash,
        fencingGeneration: BigInt(result.fencingGeneration),
        leaseExpiresAt: {
          gt: now,
          gte: new Date(completedAt - CLOCK_SKEW_MS),
        },
        expiresAt: { gt: now },
        startedAt: {
          not: null,
          lte: new Date(completedAt + CLOCK_SKEW_MS),
        },
        connector: {
          is: {
            status: { not: "revoked" },
            revokedAt: null,
            tokenExpiresAt: { gt: now },
          },
        },
      },
      data: {
        status: nextStatus,
        result: storedResult as Prisma.InputJsonValue,
        errorCode: result.ok ? null : result.error,
        completedAt: now,
        leaseId: null,
        leaseTokenHash: null,
        leaseExpiresAt: null,
      },
    });

    // The caller stops waiting after a few seconds, and a router that was
    // rebooting finishes later. Record that success where the operator looks,
    // or the subscriber keeps saying "failed" while the router already has
    // the account.
    if (
      updated.count === 1 &&
      result.ok &&
      result.operation === "router.access-account.reconcile"
    ) {
      const operation = await tx.networkConnectorOperation.findUnique({
        where: { id },
        select: { nasDeviceId: true, input: true },
      });
      const input = operation?.input as { subscriptionId?: unknown } | null;
      const subscriptionId =
        typeof input?.subscriptionId === "string" ? input.subscriptionId : null;

      if (operation && subscriptionId) {
        await tx.radiusProvision.updateMany({
          where: { subscriptionId, tenantId: connector.tenantId },
          data: {
            state: "applied",
            nasDeviceId: operation.nasDeviceId,
            resolvedAuthAuthority: "router_local",
            accountingSource: "routeros",
            appliedAt: now,
            lastError: null,
          },
        });
      }
    }

    return updated.count === 1;
  });

  if (!accepted) {
    return json({ error: "lease_invalid_or_expired" }, { status: 409 });
  }

  return json({
    accepted: true,
    operationId: id,
    status: nextStatus,
  });
}