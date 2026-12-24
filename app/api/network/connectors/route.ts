import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { audit, auditContext } from "@/lib/audit";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { connectorPresence } from "@/lib/network/connector/presence";

export const dynamic = "force-dynamic";

const CreateConnector = z.object({
  name: z.string().trim().min(1).max(80),
  routerIds: z.array(z.string().uuid()).min(1).max(25).refine((ids) => new Set(ids).size === ids.length, "routerIds must be unique"),
  expiresInDays: z.number().int().min(1).max(90).default(30),
}).strict();

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** List connector identities without ever returning their stored token hashes. */
export async function GET(request: Request) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  const { session } = auth;

  const limited = await limit(request, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const connectors = await withTenant(session.tenantId, (tx) =>
    tx.networkConnector.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        status: true,
        tokenExpiresAt: true,
        lastSeenAt: true,
        version: true,
        revokedAt: true,
        createdAt: true,
        bindings: {
          select: {
            nasDevice: { select: { id: true, name: true, nasName: true } },
          },
        },
      },
    }),
  );

  return json({
    connectors: connectors.map((connector) => ({
      ...connector,
      // The stored status says what was true at the last check-in, so a
      // stale row would read as online. Send the presence the screens show.
      presence: connectorPresence(connector),
      routers: connector.bindings.map((binding) => binding.nasDevice),
      bindings: undefined,
    })),
  });
}

/**
 * Enrol a management connector. The bearer token is returned once;
 * only its SHA-256 hash is persisted.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  const { session } = auth;

  const limited = await limit(request, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const parsed = CreateConnector.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }

  const { name, routerIds, expiresInDays } = parsed.data;
  const token = `tnv_conn_${randomBytes(32).toString("base64url")}`;
  const tokenHash = hashToken(token);
  const tokenPrefix = token.slice(0, 16);
  const tokenExpiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

  try {
    const connector = await withTenant(session.tenantId, async (tx) => {
      const routers = await tx.nasDevice.findMany({
        where: { tenantId: session.tenantId, id: { in: routerIds } },
        select: { id: true, name: true, nasName: true },
      });
      if (routers.length !== routerIds.length) {
        throw new Error("CONNECTOR_ROUTER_SCOPE_INVALID");
      }

      const created = await tx.networkConnector.create({
        data: {
          tenantId: session.tenantId,
          name,
          tokenHash,
          tokenPrefix,
          status: "pending",
          tokenExpiresAt,
        },
        select: { id: true, name: true, status: true, tokenPrefix: true, tokenExpiresAt: true },
      });

      await tx.routerConnectorBinding.createMany({
        data: routerIds.map((nasDeviceId) => ({
          tenantId: session.tenantId,
          nasDeviceId,
          connectorId: created.id,
        })),
      });

      return { ...created, routers };
    });

    await audit(
      auditContext(session, request),
      "router.connector_registered",
      "network_connector",
      connector.id,
      { after: { name: connector.name, routerIds, tokenPrefix, tokenExpiresAt } },
    );

    return json({ connector, token, warning: "Copy this token now. It cannot be retrieved again." }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "CONNECTOR_ROUTER_SCOPE_INVALID") {
      return json({ error: "one or more routers do not belong to this workspace" }, { status: 404 });
    }
    if (
      error && typeof error === "object" && "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return json({ error: "the connector name is already in use, or a router is already bound to another connector" }, { status: 409 });
    }
    throw error;
  }
}
