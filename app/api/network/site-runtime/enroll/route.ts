import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { audit, auditContext } from "@/lib/audit";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const EnrollSiteRuntime = z.object({
  siteId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  routerIds: z.array(z.string().uuid()).min(1).max(25)
    .refine((ids) => new Set(ids).size === ids.length, "routerIds must be unique"),
  expiresInDays: z.number().int().min(1).max(90).default(30),
}).strict();

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Creates the two independent identities consumed by the single installed
 * Tenvik site service. The credentials remain distinct and are returned once.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });
  const { session } = auth;

  const limited = await limit(request, BUDGETS.general, { tenantId: session.tenantId });
  if (limited) return limited;

  const parsed = EnrollSiteRuntime.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }

  const { siteId, name, routerIds, expiresInDays } = parsed.data;
  const managementToken = `tnv_conn_${randomBytes(32).toString("base64url")}`;
  const discoveryToken = `isc_${randomBytes(32).toString("hex")}`;
  const tokenExpiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

  try {
    const created = await withTenant(session.tenantId, async (tx) => {
      const site = await tx.site.findFirst({
        where: { id: siteId, tenantId: session.tenantId, isActive: true },
        select: { id: true, name: true },
      });
      if (!site) throw new Error("SITE_RUNTIME_SITE_INVALID");

      const routers = await tx.nasDevice.findMany({
        where: { tenantId: session.tenantId, siteId, id: { in: routerIds }, isActive: true },
        select: { id: true },
      });
      if (routers.length !== routerIds.length) throw new Error("SITE_RUNTIME_ROUTER_SCOPE_INVALID");

      const collector = await tx.siteCollector.create({
        data: {
          tenantId: session.tenantId,
          siteId,
          name: `${name} discovery`,
          tokenHash: hashToken(discoveryToken),
          tokenPrefix: discoveryToken.slice(0, 12),
          status: "pending",
        },
        select: { id: true, name: true, siteId: true, status: true, tokenPrefix: true },
      });

      const connector = await tx.networkConnector.create({
        data: {
          tenantId: session.tenantId,
          name,
          tokenHash: hashToken(managementToken),
          tokenPrefix: managementToken.slice(0, 16),
          status: "pending",
          tokenExpiresAt,
        },
        select: { id: true, name: true, status: true, tokenPrefix: true, tokenExpiresAt: true },
      });

      await tx.routerConnectorBinding.createMany({
        data: routerIds.map((nasDeviceId) => ({
          tenantId: session.tenantId,
          nasDeviceId,
          connectorId: connector.id,
        })),
      });

      return { site, routers, connector, collector };
    });

    await audit(
      auditContext(session, request),
      "router.connector_registered",
      "network_connector",
      created.connector.id,
      {
        after: {
          name: created.connector.name,
          siteId,
          routerIds,
          collectorId: created.collector.id,
          tokenPrefix: created.connector.tokenPrefix,
          tokenExpiresAt,
          enrollmentMode: "integrated_site_runtime",
        },
      },
    );

    return json({
      site: created.site,
      connector: created.connector,
      collector: created.collector,
      managementToken,
      discoveryToken,
      note: "Both credentials are shown once. They are stored separately on the site computer and retain separate permissions.",
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "SITE_RUNTIME_SITE_INVALID") {
      return json({ error: "that active site does not belong to this organisation" }, { status: 404 });
    }
    if (error instanceof Error && error.message === "SITE_RUNTIME_ROUTER_SCOPE_INVALID") {
      return json({ error: "one or more active routers do not belong to this organisation" }, { status: 404 });
    }
    if (
      error && typeof error === "object" && "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return json({ error: "the site runtime name is already in use, or a router is already bound to another connector" }, { status: 409 });
    }
    throw error;
  }
}
