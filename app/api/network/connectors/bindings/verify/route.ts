import { z } from "zod";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  readNetworkConnectorBearer,
  withNetworkConnector,
} from "@/lib/network/connector/auth";

export const dynamic = "force-dynamic";

const VerifyBindingRequest = z.object({
  routerId: z.string().uuid(),
}).strict();

/**
 * Verify that this connector is bound to the selected active MikroTik.
 * The connector bearer authenticates the caller; the browser cannot choose
 * a connector id or ask about another tenant's router.
 */
export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general, {});
  if (limited) return limited;

  const token = readNetworkConnectorBearer(request);
  if (!token) return json({ error: "unauthorised" }, { status: 401 });

  const parsed = VerifyBindingRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid_router_id" }, { status: 400 });

  const binding = await withNetworkConnector(token, async (tx, connector) => {
    const row = await tx.routerConnectorBinding.findFirst({
      where: {
        tenantId: connector.tenantId,
        connectorId: connector.id,
        nasDeviceId: parsed.data.routerId,
        nasDevice: {
          is: {
            isActive: true,
            vendor: "mikrotik",
          },
        },
      },
      select: {
        nasDevice: {
          select: {
            id: true,
            name: true,
            siteId: true,
          },
        },
      },
    });
    if (!row?.nasDevice.siteId) return null;
    const site = await tx.site.findFirst({
      where: {
        id: row.nasDevice.siteId,
        tenantId: connector.tenantId,
        isActive: true,
      },
      select: { id: true, name: true },
    });
    if (!site) return null;
    return { ...row.nasDevice, siteName: site.name };
  });

  if (!binding) {
    return json({
      bound: false,
      error: "router_not_bound_to_this_connector",
      message: "This router is not in this site's approved cloud binding. No local credential was saved.",
    }, { status: 404 });
  }

  return json({
    bound: true,
    router: binding,
  });
}
