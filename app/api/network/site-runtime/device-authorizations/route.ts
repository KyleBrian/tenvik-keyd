import { z } from "zod";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { audit, auditContext } from "@/lib/audit";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { createSiteRuntimeDeviceCode, hashSiteRuntimeDeviceCode } from "@/lib/network/device-authorization";

export const dynamic = "force-dynamic";

const CreateAuthorization = z.object({
  siteId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  routerIds: z.array(z.string().uuid()).min(1).max(25)
    .refine((ids) => new Set(ids).size === ids.length, "routerIds must be unique"),
}).strict();

export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const limited = await limit(request, BUDGETS.general, { tenantId: auth.session.tenantId });
  if (limited) return limited;

  const parsed = CreateAuthorization.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }

  const { siteId, name, routerIds } = parsed.data;
  const nameInUse = await withTenant(auth.session.tenantId, (tx) =>
    tx.networkConnector.findFirst({
      where: { tenantId: auth.session.tenantId, name },
      select: { id: true },
    }),
  );
  if (nameInUse) {
    return json(
      { error: "a site service with this name already exists; choose another name" },
      { status: 409 },
    );
  }
  // 64 bits of entropy, displayed in groups for reliable manual entry.
  const userCode = createSiteRuntimeDeviceCode();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  const authorization = await withTenant(auth.session.tenantId, async (tx) => {
    const site = await tx.site.findFirst({
      where: { id: siteId, tenantId: auth.session.tenantId, isActive: true },
      select: { id: true, name: true },
    });
    if (!site) throw new Error("SITE_RUNTIME_SITE_INVALID");

    const routers = await tx.nasDevice.findMany({
      where: {
        tenantId: auth.session.tenantId,
        siteId,
        id: { in: routerIds },
        isActive: true,
      },
      select: { id: true },
    });
    if (routers.length !== routerIds.length) throw new Error("SITE_RUNTIME_ROUTER_SCOPE_INVALID");

    await tx.$executeRaw`
      INSERT INTO public.site_runtime_device_authorizations
        (tenant_id, site_id, name, router_ids, user_code_hash, expires_at)
      VALUES
        (${auth.session.tenantId}::uuid, ${siteId}::uuid, ${name},
         ${JSON.stringify(routerIds)}::jsonb, ${hashSiteRuntimeDeviceCode(userCode)}, ${expiresAt})
    `;

    return { site };
  }).catch((error) => {
    if (error instanceof Error && error.message === "SITE_RUNTIME_SITE_INVALID") return null;
    if (error instanceof Error && error.message === "SITE_RUNTIME_ROUTER_SCOPE_INVALID") return null;
    throw error;
  });

  if (!authorization) {
    const siteExists = await withTenant(auth.session.tenantId, (tx) =>
      tx.site.findFirst({ where: { id: siteId, tenantId: auth.session.tenantId, isActive: true }, select: { id: true } }),
    );
    return siteExists
      ? json({ error: "one or more active routers do not belong to the selected site" }, { status: 404 })
      : json({ error: "that active site does not belong to this workspace" }, { status: 404 });
  }

  await audit(
    auditContext(auth.session, request),
    "router.connector_device_authorization_created",
    "site_runtime_device_authorization",
    siteId,
    { after: { siteId, routerIds, expiresAt, enrollmentMode: "short_lived_device_authorization" } },
  );

  return json({
    userCode,
    site: authorization.site,
    expiresAt,
    expiresInSeconds: 600,
    instructions: "Open the Tenvik Windows setup assistant and enter this one-time code. It expires in 10 minutes and can be used only once.",
  }, { status: 201 });
}
