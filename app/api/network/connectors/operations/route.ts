import { randomUUID } from "node:crypto";
import { z } from "zod";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { audit, auditContext } from "@/lib/audit";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const ReadOperation = z.enum([
  "router.system.resource.read",
  "router.system.identity.read",
  "router.pppoe.active.read",
  "router.hotspot.active.read",
]);

function supportsActiveSessionReads(version: string | null): boolean {
  const match = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 1);
}

const CreateOperation = z.object({
  routerId: z.string().uuid(),
  operation: ReadOperation,
}).strict();

/**
 * Create a short-lived, tenant-scoped read-only request for the connector
 * explicitly bound to this router. The browser cannot nominate a connector,
 * host, port, credential, command or RouterOS path.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  const { session } = auth;

  const limited = await limit(request, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const parsed = CreateOperation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }

  const now = new Date();
  const outcome = await withTenant(session.tenantId, async (tx) => {
    const binding = await tx.routerConnectorBinding.findFirst({
      where: {
        tenantId: session.tenantId,
        nasDeviceId: parsed.data.routerId,
        nasDevice: { is: { vendor: "mikrotik" } },
      },
      select: {
        connector: {
          select: {
            id: true,
            name: true,
            version: true,
            status: true,
            lastSeenAt: true,
            tokenExpiresAt: true,
            revokedAt: true,
          },
        },
        nasDevice: { select: { id: true, name: true } },
      },
    });

    if (!binding) return { error: "router_connector_not_bound" as const };
    const connector = binding.connector;
    const fresh =
      connector.status === "online" &&
      connector.revokedAt === null &&
      connector.tokenExpiresAt > now &&
      connector.lastSeenAt !== null &&
      now.getTime() - connector.lastSeenAt.getTime() <= 120_000;

    if (!fresh) return { error: "connector_offline" as const };
    const needsSessionReads =
      parsed.data.operation === "router.pppoe.active.read" ||
      parsed.data.operation === "router.hotspot.active.read";
    if (needsSessionReads && !supportsActiveSessionReads(connector.version)) {
      return {
        error: "connector_update_required" as const,
        connectorVersion: connector.version,
      };
    }

    const operation = await tx.networkConnectorOperation.create({
      data: {
        tenantId: session.tenantId,
        connectorId: connector.id,
        nasDeviceId: binding.nasDevice.id,
        operation: parsed.data.operation,
        input: {},
        status: "pending",
        idempotencyKey: randomUUID(),
        maxAttempts: 3,
        expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
      },
      select: {
        id: true,
        operation: true,
        status: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    return {
      operation,
      connector: connector.name,
      router: binding.nasDevice.name,
    };
  });

  if ("error" in outcome) {
    const status = outcome.error === "router_connector_not_bound" ? 404 : 409;
    return json({
      error: outcome.error,
      message: outcome.error === "connector_offline"
        ? "The router's management connector is offline or has not checked in recently."
        : outcome.error === "connector_update_required"
          ? `Active-session reads require connector v1.1.0 or later. This router reports ${"connectorVersion" in outcome ? outcome.connectorVersion ?? "an unknown version" : "an unknown version"}.`
          : "This router is not bound to a management connector.",
    }, { status });
  }

  await audit(
    auditContext(session, request),
    "router.connector_operation_queued",
    "network_connector_operation",
    outcome.operation.id,
    {
      after: {
        routerId: parsed.data.routerId,
        operation: parsed.data.operation,
        connector: outcome.connector,
      },
    },
  );

  return json({
    operation: outcome.operation,
    connector: outcome.connector,
    router: outcome.router,
  }, { status: 202 });
}

/** Read the status/result of one operation within the current tenant only. */
export async function GET(request: Request) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  const { session } = auth;

  const limited = await limit(request, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!z.string().uuid().safeParse(id).success)
    return json({ error: "invalid_operation_id" }, { status: 400 });

  const operation = await withTenant(session.tenantId, (tx) =>
    tx.networkConnectorOperation.findFirst({
      where: { id, tenantId: session.tenantId },
      select: {
        id: true,
        nasDeviceId: true,
        operation: true,
        status: true,
        result: true,
        errorCode: true,
        attempts: true,
        createdAt: true,
        startedAt: true,
        completedAt: true,
        expiresAt: true,
      },
    }),
  );

  if (!operation) return json({ error: "operation_not_found" }, { status: 404 });
  return json({ operation });
}
