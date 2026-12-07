import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { json } from "@/lib/http";
import { withToken, setTenantContext } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { hashSiteRuntimeDeviceCode, normalizeSiteRuntimeDeviceCode } from "@/lib/network/device-authorization";

export const dynamic = "force-dynamic";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const ExchangeRequest = z.object({
  userCode: z.string().regex(/^[A-Fa-f0-9]{12}$/),
}).strict();

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const parsed = ExchangeRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "enter the 12-character code shown in Tenvik" }, { status: 400 });

  const normalizedCode = normalizeSiteRuntimeDeviceCode(parsed.data.userCode);
  if (!normalizedCode) return json({ error: "enter the 12-character code shown in Tenvik" }, { status: 400 });
  const userCodeHash = hashSiteRuntimeDeviceCode(normalizedCode);
  const now = new Date();

  const result = await withToken(userCodeHash, async (tx) => {
    const rows = await tx.$queryRaw<Array<{
      id: string;
      tenant_id: string;
      site_id: string;
      name: string;
      router_ids: string[];
    }>>`
      SELECT id, tenant_id, site_id, name, router_ids
      FROM public.site_runtime_device_authorizations
      WHERE user_code_hash = ${userCodeHash}
        AND consumed_at IS NULL
        AND expires_at > ${now}
      LIMIT 1
      FOR UPDATE
    `;
    const grant = rows[0];
    if (!grant) return null;

    await setTenantContext(tx, grant.tenant_id);
    const claimed = await tx.$executeRaw`
      UPDATE public.site_runtime_device_authorizations
      SET consumed_at = ${now}
      WHERE id = ${grant.id}::uuid
        AND consumed_at IS NULL
        AND expires_at > ${now}
    `;
    if (claimed !== 1) return null;

    const site = await tx.site.findFirst({
      where: { id: grant.site_id, tenantId: grant.tenant_id, isActive: true },
      select: { id: true, name: true },
    });
    if (!site) throw new Error("The selected site is no longer active.");

    const routerIds = Array.isArray(grant.router_ids) ? grant.router_ids : [];
    if (routerIds.length < 1 || routerIds.length > 25) {
      throw new Error("The approved router scope is invalid.");
    }
    const routers = await tx.nasDevice.findMany({
      where: {
        tenantId: grant.tenant_id,
        siteId: grant.site_id,
        isActive: true,
        id: { in: routerIds },
      },
      select: { id: true },
    });
    if (routers.length !== routerIds.length) {
      throw new Error("The approved router scope changed. Start enrollment again from Tenvik.");
    }

    const managementToken = `tnv_conn_${randomBytes(32).toString("base64url")}`;
    const discoveryToken = `isc_${randomBytes(32).toString("hex")}`;
    const tokenExpiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const connector = await tx.networkConnector.create({
      data: {
        tenantId: grant.tenant_id,
        name: grant.name,
        tokenHash: hashSiteRuntimeDeviceCode(managementToken).replace(/^[\s\S]*$/, ""),
        tokenPrefix: managementToken.slice(0, 16),
        status: "pending",
        tokenExpiresAt,
      },
      select: { id: true, name: true, status: true, tokenPrefix: true, tokenExpiresAt: true },
    });
    const collector = await tx.siteCollector.create({
      data: {
        tenantId: grant.tenant_id,
        siteId: grant.site_id,
        name: `${grant.name} discovery`,
        tokenHash: hashToken(discoveryToken),
        tokenPrefix: discoveryToken.slice(0, 12),
        status: "pending",
      },
      select: { id: true, name: true, siteId: true, status: true, tokenPrefix: true },
    });
    await tx.routerConnectorBinding.createMany({
      data: routerIds.map((nasDeviceId) => ({
        tenantId: grant.tenant_id,
        nasDeviceId,
        connectorId: connector.id,
      })),
    });

    return {
      site,
      connector,
      collector,
      managementToken,
      discoveryToken,
    };
  });

  if (!result) return json({ error: "this code is invalid, expired, or has already been used; create a new code in Tenvik" }, { status: 410 });

  return json({
    site: result.site,
    connector: result.connector,
    collector: result.collector,
    managementToken: result.managementToken,
    discoveryToken: result.discoveryToken,
  }, { status: 201 });
}
