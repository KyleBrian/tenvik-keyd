/**
 * Router health.
 *
 * The answer to "is the network up?", and the fuel for the attention
 * centre's "a router has stopped answering" item.
 *
 * The rows are written by the `probe_routers` job. This route only reads
 * them — a health endpoint that PROBES on every request would be a health
 * endpoint that takes the router down.
 */

import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { discoveryReport } from "@/lib/service-discovery";

export const dynamic = "force-dynamic";

/**
 * The health of every router for the tenant.
 *
 * The most recent row per router, plus how long the router has been
 * answering for. A router whose last successful check was fourteen minutes
 * ago is a router the operator needs to know about, and that fact is only
 * visible if the last check is reported alongside the current state.
 */
export async function GET(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const health = await withTenant(session.tenantId, async (tx) => {
    const devices = await tx.nasDevice.findMany({
      where: { tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        nasName: true,
        isActive: true,
        healthStatus: true,
        healthCheckedAt: true,
        healthError: true,
        siteId: true,
        site: { select: { name: true, code: true } },
      },
      orderBy: { name: "asc" },
    });

    const rows = await tx.routerHealth.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { checkedAt: "desc" },
      take: 500,
    });

    // The most recent row per router. The query above is bounded, so
    // this is a small in-memory fold rather than a window function.
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.nasDeviceId)) latest.set(row.nasDeviceId, row);
    }

    return devices.map((device) => {
      const last = latest.get(device.id) ?? null;
      const lastOk = rows.find(
        (row) => row.nasDeviceId === device.id && row.ok,
      );

      return {
        deviceId: device.id,
        name: device.name,
        nasName: device.nasName,
        isActive: device.isActive,

        // The CURRENT state, written onto the router by the probe.
        //
        // This is the fast answer. The history below is the record. The
        // two can disagree for a moment — the probe writes the state and
        // the row in the same transaction, so they cannot disagree for
        // long — and when they do, the state column is the one the
        // operator acts on.
        healthStatus: device.healthStatus,
        healthCheckedAt: device.healthCheckedAt,
        healthError: device.healthError,

        // The site the router serves. A router that is down at a known
        // site is a whole location being down, which is a bigger problem
        // than a router being down somewhere unattributed.
        siteId: device.siteId,
        siteName: device.site?.name ?? null,
        siteCode: device.site?.code ?? null,

        ok: last?.ok ?? null,
        cpu: last?.cpu ?? null,
        memory: last?.memory ?? null,
        freeDiskKb: last?.freeDiskKb ?? null,
        uptimeSeconds: last?.uptimeSeconds ?? null,
        version: last?.version ?? null,
        error: last?.error ?? null,
        checkedAt: last?.checkedAt ?? null,
        // How long the router has been answering. This is the number that
        // turns "the router is down" into "the router has been down for
        // 14 minutes", which is what an operator can actually act on.
        lastOkAt: lastOk?.checkedAt ?? null,
        silentForSeconds: lastOk
          ? Math.round(
              (Date.now() - lastOk.checkedAt.getTime()) / 1000,
            )
          : null,
      };
    });
  });

  return json({
    routers: health,
    services: await discoveryReport(),
    checkedAt: new Date().toISOString(),
  });
}
