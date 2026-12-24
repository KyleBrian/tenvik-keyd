/**
 * Wiring a router through the site connector.
 *
 * A Vercel worker cannot open a socket into a router's private LAN, so a
 * connector-bound router must never be reached with the direct RouterOS
 * client. This module owns the cloud half of that rule for RADIUS wiring
 * and hotspot-portal setup: resolve the binding, refuse to queue work for a
 * connector that could not execute it, and report success only when the
 * connector confirmed the write.
 */

import { createHash, randomUUID } from "node:crypto";
import { withTenant } from "@/lib/db";
import {
  type RadiusWirePersistedOperationInput,
  type HotspotPortalWireOperationInput,
  type HotspotServerSetupOperationInput,
} from "./protocol";
import { connectorPresence } from "./presence";

export const WIRING_CONNECTOR_VERSION = "1.5.0";

const READBACK_WAIT_MS = 12_000;
const READBACK_POLL_MS = 500;

export type HotspotSetupChange = { step: string; action: "created" | "updated" | "unchanged" | "failed"; detail?: string | null };

export type WiringOutcome =
  | { status: "applied"; detail: string; changes?: string[]; setupChanges?: HotspotSetupChange[] }
  | { status: "pending"; detail: string; changes?: string[]; setupChanges?: HotspotSetupChange[] }
  | { status: "failed"; detail: string; changes?: string[]; setupChanges?: HotspotSetupChange[] }
  | { status: "unmanaged"; detail: string };

export function supportsWiring(version: string | null): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major > 1) return true;
  if (major < 1) return false;
  if (minor > 5) return true;
  if (minor < 5) return false;
  return Number(match[3]) >= 0;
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
        "The management connector for this router has been revoked. Re-enroll it before wiring.",
    };
  }
  if (connectorPresence(connector, now) !== "online") {
    return {
      bound: true,
      usable: false,
      reason: `${connector.name} is offline or has not checked in recently, so the router was not wired.`,
    };
  }
  if (connector.tokenExpiresAt <= now) {
    return {
      bound: true,
      usable: false,
      reason: `${connector.name}'s enrollment has expired. Re-enroll it to wire this router.`,
    };
  }
  if (!supportsWiring(connector.version)) {
    return {
      bound: true,
      usable: false,
      reason: `Connector update required: wiring needs version ${WIRING_CONNECTOR_VERSION} or later on ${connector.name}.`,
    };
  }

  return { bound: true, usable: true, binding };
}

async function queueAndPoll(
  tenantId: string,
  nasDeviceId: string,
  connectorId: string,
  connectorName: string,
  operation: "router.radius.wire" | "router.hotspot.portal.wire" | "router.hotspot.server.setup",
  input:
    | RadiusWirePersistedOperationInput["input"]
    | HotspotPortalWireOperationInput["input"]
    | HotspotServerSetupOperationInput["input"],
  now: Date,
  idempotencyKey: string,
): Promise<WiringOutcome> {
  await withTenant(tenantId, (tx) =>
    tx.networkConnectorOperation.createMany({
      data: [
        {
          tenantId,
          connectorId,
          nasDeviceId,
          operation,
          input,
          status: "pending",
          idempotencyKey,
          maxAttempts: 3,
          expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
        },
      ],
      skipDuplicates: true,
    }),
  );

  const operationRow = await withTenant(tenantId, (tx) =>
    tx.networkConnectorOperation.findFirst({
      where: { tenantId, idempotencyKey },
      select: { id: true, status: true, result: true, errorCode: true, expiresAt: true },
    }),
  );

  if (!operationRow) {
    return {
      status: "pending",
      detail: "The wiring request was queued, but its operation could not be read back yet.",
    };
  }

  const deadline = now.getTime() + READBACK_WAIT_MS;
  let current = operationRow;

  while (Date.now() < deadline) {
    if (current.status === "succeeded") {
      const data = (current.result as { data?: { changes?: string[] | HotspotSetupChange[] } } | null)?.data;
      if (operation === "router.hotspot.server.setup") {
        return {
          status: "applied",
          detail: `${connectorName} confirmed the HotSpot setup on the router.`,
          setupChanges: data?.changes as HotspotSetupChange[] | undefined,
        };
      }
      return {
        status: "applied",
        detail: `${connectorName} confirmed the wiring on the router.`,
        changes: data?.changes as string[] | undefined,
      };
    }
    if (current.status === "failed" || current.status === "cancelled") {
      return {
        status: "failed",
        detail: `${connectorName} could not wire the router (${current.errorCode ?? "unknown_error"}).`,
      };
    }
    if (current.expiresAt <= new Date()) {
      return {
        status: "failed",
        detail: `${connectorName} did not finish wiring before the operation expired.`,
      };
    }

    await new Promise((resolve) => setTimeout(resolve, READBACK_POLL_MS));

    const refreshed = await withTenant(tenantId, (tx) =>
      tx.networkConnectorOperation.findFirst({
        where: { tenantId, id: operationRow.id },
        select: { id: true, status: true, result: true, errorCode: true, expiresAt: true },
      }),
    );
    if (!refreshed) break;
    current = refreshed;
  }

  return {
    status: "pending",
    detail: `The wiring request was queued for ${connectorName} and has not been confirmed by RouterOS read-back yet.`,
  };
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

export async function wireRadiusThroughConnector(args: {
  tenantId: string;
  nasDeviceId: string;
  serverIp: string;
  coaPort: number;
  services: Array<"ppp" | "hotspot">;
}): Promise<WiringOutcome> {
  const now = new Date();
  const binding = await resolveBinding(args.tenantId, args.nasDeviceId, now);

  if (!binding.bound) {
    return { status: "unmanaged", detail: "This router has no management connector bound." };
  }
  if (!binding.usable) {
    return { status: "failed", detail: binding.reason };
  }

  const stored = await withTenant(args.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { id: args.nasDeviceId, tenantId: args.tenantId },
      select: { radiusSecret: true },
    }),
  );
  if (!stored?.radiusSecret) {
    return { status: "failed", detail: "No RADIUS shared secret is configured for this router." };
  }
  // Fingerprint the encrypted value, never the plaintext secret, so a
  // deliberate secret rotation creates a fresh idempotent operation.
  const secretVersion = createHash("sha256")
    .update(stored.radiusSecret)
    .digest("hex")
    .slice(0, 16);
  const key = `radius-wire:${args.nasDeviceId}:${args.serverIp}:${args.coaPort}:${args.services.join(",")}:${secretVersion}`;
  const input = {
    tenantId: args.tenantId,
    serverIp: args.serverIp,
    coaPort: args.coaPort,
    services: args.services,
  };

  return queueAndPoll(
    args.tenantId,
    args.nasDeviceId,
    binding.binding.connectorId,
    binding.binding.connector.name,
    "router.radius.wire",
    input,
    now,
    key,
  );
}

export async function setupHotspotServerThroughConnector(args: {
  tenantId: string;
  nasDeviceId: string;
  serverName: string;
  interfaceName: string;
  addressCidr: string;
  poolName: string;
  poolRange: string;
  profileName: string;
}): Promise<WiringOutcome> {
  const now = new Date();
  const binding = await resolveBinding(args.tenantId, args.nasDeviceId, now);
  if (!binding.bound) return { status: "unmanaged", detail: "This router has no management connector bound." };
  if (!binding.usable) return { status: "failed", detail: binding.reason };

  const key = [
    "hotspot-server-setup", args.nasDeviceId, args.serverName, args.interfaceName,
    args.addressCidr, args.poolName, args.poolRange, args.profileName,
  ].join(":");
  return queueAndPoll(
    args.tenantId,
    args.nasDeviceId,
    binding.binding.connectorId,
    binding.binding.connector.name,
    "router.hotspot.server.setup",
    {
      tenantId: args.tenantId,
      serverName: args.serverName,
      interfaceName: args.interfaceName,
      addressCidr: args.addressCidr,
      poolName: args.poolName,
      poolRange: args.poolRange,
      profileName: args.profileName,
    },
    now,
    key,
  );
}

export async function wireHotspotPortalThroughConnector(args: {
  tenantId: string;
  nasDeviceId: string;
  portalUrl: string;
  walledGardenHosts: string[];
}): Promise<WiringOutcome> {
  const now = new Date();
  const binding = await resolveBinding(args.tenantId, args.nasDeviceId, now);

  if (!binding.bound) {
    return { status: "unmanaged", detail: "This router has no management connector bound." };
  }
  if (!binding.usable) {
    return { status: "failed", detail: binding.reason };
  }

  const key = `hotspot-portal-wire:${args.nasDeviceId}:${args.portalUrl}`;
  const input = {
    tenantId: args.tenantId,
    portalUrl: args.portalUrl,
    walledGardenHosts: args.walledGardenHosts,
  };

  return queueAndPoll(
    args.tenantId,
    args.nasDeviceId,
    binding.binding.connectorId,
    binding.binding.connector.name,
    "router.hotspot.portal.wire",
    input,
    now,
    key,
  );
}
