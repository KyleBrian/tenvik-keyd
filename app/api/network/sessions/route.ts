import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { nasTargetsFrom } from "@/lib/network/nas";
import { scanRouter } from "@/lib/network/scan";
import { directRouterAccessFailure } from "@/lib/network/router-target";

/**
 * Live sessions, read off the routers.
 *
 * This route used to return the usage rollups — daily and monthly
 * aggregates — under the label "live sessions", and nothing in the console
 * ever called it. An operator asking "who is on the network right now?" was
 * being handed last month's totals.
 *
 * A live session comes from the router, not from the database. PPPoE and
 * hotspot sessions are read from the router's own session table over the
 * RouterOS API, which means the answer is the state of the network at this
 * moment rather than the state of the billing cycle.
 *
 * Every router in the operator's account is scanned, and a router that
 * cannot be reached is reported as such rather than dropped — one dead
 * router must not hide the traffic on the others.
 */
export async function GET(req: Request) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;
  const tenantId = session.tenantId;

  const deviceId = new URL(req.url).searchParams.get("nasDeviceId");

  const rows = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: deviceId ? { id: deviceId, tenantId } : { tenantId, isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        nasName: true,
        ipAddress: true,
        coaPort: true,
        apiPort: true,
        vendor: true,
        radiusServerIp: true,
        routerUsername: true,
        routerPassword: true,
        radiusSecret: true,
      },
    }),
  );

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { radiusServerIp: true },
    }),
  );

  const targets = nasTargetsFrom(rows, tenantId);

  const routers = await Promise.all(
    targets.map(async (target) => {
      const row = rows.find((r) => r.id === target.id)!;
      const connectorBlock = await directRouterAccessFailure(tenantId, target.id);
      if (connectorBlock) {
        return {
          id: target.id,
          name: target.name,
          ok: false,
          error: connectorBlock.error,
          identity: null,
          wiring: null,
          sessions: [],
        };
      }
      const username = target.routerUsername ?? process.env.ROUTEROS_USER ?? null;
      const password = target.routerPassword ?? process.env.ROUTEROS_PASSWORD ?? null;

      if (!username || !password) {
        return {
          id: target.id,
          name: target.name,
          ok: false,
          error:
            "no RouterOS credentials are available for this router. Set them on the router row.",
          identity: null,
          wiring: null,
          sessions: [],
        };
      }

      const scan = await scanRouter({
        host: row.ipAddress ?? row.nasName,
        port: row.apiPort,
        username,
        password,
        radiusIp: row.radiusServerIp ?? tenant?.radiusServerIp ?? null,
        timeoutMs: 8000,
      });

      return {
        id: target.id,
        name: target.name,
        ok: scan.ok,
        error: scan.error,
        identity: scan.identity,
        wiring: scan.wiring,
        sessions: scan.sessions,
      };
    }),
  );

  return json({ routers });
}
