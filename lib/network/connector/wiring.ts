/**
 * Read-only RouterOS status through the local site connector.
 * Connector-bound routers are never reached through direct cloud sockets.
 */

import { randomUUID } from "node:crypto";
import { withTenant } from "@/lib/db";
import { connectorPresence } from "./presence";

export const READ_ONLY_CONNECTOR_VERSION = "1.5.0";

const READBACK_WAIT_MS = 12_000;
const READBACK_POLL_MS = 500;

export function supportsReadOnlyOperations(version: string | null): boolean {
  const match = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= 0)));
}

interface BindingRow {
  connectorId: string;
  nasDeviceId: string;
  connector: {
    name: string;
    version: string | null;
    status: string;
    lastSeenAt: Date | null;
    tokenExpiresAt: Date;
    revokedAt: Date | null;
  };
}

async function resolveBinding(
  tenantId: string,
  nasDeviceId: string,
  now: Date,
): Promise<
  | { bound: false }
  | { bound: true; usable: true; binding: BindingRow }
  | { bound: true; usable: false; reason: string }
> {
  const binding = await withTenant(tenantId, (tx) =>
    tx.routerConnectorBinding.findFirst({
      where: { tenantId, nasDeviceId },
      select: {
        connectorId: true,
        nasDeviceId: true,
        connector: {
          select: {
            name: true,
            version: true,
            status: true,
            lastSeenAt: true,
            tokenExpiresAt: true,
            revokedAt: true,
          },
        },
      },
    }),
  );

  if (!binding) return { bound: false };

  const connector = binding.connector;
  if (connector.revokedAt !== null || connector.status === "revoked") {
    return {
      bound: true,
      usable: false,
      reason:
        "The management connector for this router has been revoked. Re-enroll it before requesting remote checks.",
    };
  }
  if (connectorPresence(connector, now) !== "online") {
    return {
      bound: true,
      usable: false,
      reason: `${connector.name} is offline or has not checked in recently, so the router was not checked.`,
    };
  }
  if (connector.tokenExpiresAt <= now) {
    return {
      bound: true,
      usable: false,
      reason: `${connector.name}'s enrollment has expired. Re-enroll it to check this router.`,
    };
  }
  if (!supportsReadOnlyOperations(connector.version)) {
    return {
      bound: true,
      usable: false,
      reason: `Connector update required: read-only router checks need version ${READ_ONLY_CONNECTOR_VERSION} or later on ${connector.name}.`,
    };
  }

  return { bound: true, usable: true, binding };
}


export type ConnectorResourceReadOutcome =
  | { status: "unmanaged" }
  | { status: "succeeded"; connectorName: string; attributes: Record<string, string> }
  | { status: "pending"; connectorName: string; detail: string }
  | { status: "failed"; connectorName?: string; detail: string };

/**
 * Read RouterOS system resources through the local connector when a router
 * is connector-bound. A bound router never falls back to a cloud TCP socket.
 */
export async function readRouterResourcesThroughConnector(args: {
  tenantId: string;
  nasDeviceId: string;
}): Promise<ConnectorResourceReadOutcome> {
  const now = new Date();
  const binding = await resolveBinding(args.tenantId, args.nasDeviceId, now);
  if (!binding.bound) return { status: "unmanaged" };
  if (!binding.usable) return { status: "failed", detail: binding.reason };

  const idempotencyKey = `router-resource-read:${args.nasDeviceId}:${randomUUID()}`;
  const expiresAt = new Date(now.getTime() + 60_000);

  await withTenant(args.tenantId, (tx) =>
    tx.networkConnectorOperation.create({
      data: {
        tenantId: args.tenantId,
        connectorId: binding.binding.connectorId,
        nasDeviceId: args.nasDeviceId,
        operation: "router.system.resource.read",
        input: {},
        status: "pending",
        idempotencyKey,
        maxAttempts: 2,
        expiresAt,
      },
      select: { id: true },
    }),
  );

  const operation = await withTenant(args.tenantId, (tx) =>
    tx.networkConnectorOperation.findFirst({
      where: { tenantId: args.tenantId, idempotencyKey },
      select: { id: true, status: true, result: true, errorCode: true, expiresAt: true },
    }),
  );
  if (!operation) {
    return {
      status: "pending",
      connectorName: binding.binding.connector.name,
      detail: "The remote health check was queued but could not be read back yet.",
    };
  }

  const deadline = Date.now() + READBACK_WAIT_MS;
  let current = operation;
  while (Date.now() < deadline) {
    if (current.status === "succeeded") {
      const result = current.result as {
        data?: { kind?: string; attributes?: Record<string, string> };
      } | null;
      if (result?.data?.kind !== "system_resource" || !result.data.attributes) {
        return {
          status: "failed",
          connectorName: binding.binding.connector.name,
          detail: "The connector returned an invalid RouterOS resource result.",
        };
      }
      return {
        status: "succeeded",
        connectorName: binding.binding.connector.name,
        attributes: result.data.attributes,
      };
    }
    if (current.status === "failed" || current.status === "cancelled") {
      return {
        status: "failed",
        connectorName: binding.binding.connector.name,
        detail: `${binding.binding.connector.name} could not read RouterOS resources (${current.errorCode ?? "unknown_error"}).`,
      };
    }
    if (current.expiresAt <= new Date()) {
      return {
        status: "failed",
        connectorName: binding.binding.connector.name,
        detail: `${binding.binding.connector.name} did not complete the RouterOS read before the operation expired.`,
      };
    }

    await new Promise((resolve) => setTimeout(resolve, READBACK_POLL_MS));
    const refreshed = await withTenant(args.tenantId, (tx) =>
      tx.networkConnectorOperation.findFirst({
        where: { tenantId: args.tenantId, id: operation.id },
        select: { id: true, status: true, result: true, errorCode: true, expiresAt: true },
      }),
    );
    if (!refreshed) break;
    current = refreshed;
  }

  return {
    status: "pending",
    connectorName: binding.binding.connector.name,
    detail: `The health check is queued for ${binding.binding.connector.name} and has not yet been confirmed by RouterOS.`,
  };
}

