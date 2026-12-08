import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { nasTargetsFrom } from "@/lib/network/nas";

import { findSessionsForUser, withdrawAccess } from "@/lib/worker/handlers/billing";
import { routerOsCredentials } from "@/lib/worker/handlers/billing";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;
  const tenantId = session.tenantId;
  const { id } = await params;

  const sub = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        radiusUsername: true,
        radiusProvision: { select: { nasDeviceId: true } },
      },
    }),
  );

  if (!sub) {
    return NextResponse.json({ error: "Subscriber not found." }, { status: 404 });
  }

  const rows = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        nasName: true,
        coaPort: true,
        vendor: true,
        radiusServerIp: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        ipAddress: true,
      },
    }),
  );

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({ where: { id: tenantId }, select: { radiusServerIp: true } }),
  );

  const targets = nasTargetsFrom(rows, tenantId);
  const scoped =
    sub.radiusProvision?.nasDeviceId
      ? targets.filter((t) => t.id === sub.radiusProvision!.nasDeviceId)
      : targets;

  const wantedUsername = sub.radiusUsername.trim().toLowerCase();

  const routers = await Promise.all(
    scoped.map(async (target) => {
      const row = rows.find((r) => r.id === target.id)!;
      const username = target.routerUsername ?? process.env.ROUTEROS_USER ?? null;
      const password = target.routerPassword ?? process.env.ROUTEROS_PASSWORD ?? null;
      if (!username || !password) {
        return { id: target.id, name: target.name, ok: false, error: "no RouterOS credentials", session: null };
      }
      const client = new (await import("@/lib/network/routeros")).RouterOsClient({
        host: row.ipAddress ?? row.nasName,
        username,
        password,
        timeoutMs: 5000,
      });
      try {
        await client.login();
        const { normaliseRouterOsSessions } = await import("@/lib/network/session-log");
        // Targeted read first: ask the router only for this subscriber's
        // sessions instead of pulling every active session on the box.
        // Some RouterOS versions reject the `?name=` query form, so on
        // any throw we fall back to the full active-session scan and
        // filter client-side. A connected subscriber must never be
        // reported offline just because the filter is unsupported.
        let pppRows: any[];
        let hotspotRows: any[];
        try {
          pppRows = await client.command(["/ppp/active/print", `?name=${sub.radiusUsername}`]);
          hotspotRows = await client.command(["/ip/hotspot/active/print", `?name=${sub.radiusUsername}`]);
          // If the filter silently produced nothing, verify against the
          // full scan so a supported-but-empty filter is not mistaken
          // for "offline".
          if (pppRows.length === 0 && hotspotRows.length === 0) {
            const [fullPpp, fullHotspot] = await Promise.all([
              client.activePppSessions(),
              client.activeHotspotUsers(),
            ]);
            if (
              fullPpp.some((r: any) => String(r["name"] ?? r["user"] ?? "").trim().toLowerCase() === wantedUsername) ||
              fullHotspot.some((r: any) => String(r["name"] ?? r["user"] ?? "").trim().toLowerCase() === wantedUsername)
            ) {
              pppRows = fullPpp;
              hotspotRows = fullHotspot;
            }
          }
        } catch {
          pppRows = await client.activePppSessions();
          hotspotRows = await client.activeHotspotUsers();
        }
        const normalised = [
          ...normaliseRouterOsSessions(pppRows, "pppoe").filter(
            (s) => s.username?.trim().toLowerCase() === wantedUsername,
          ),
          ...normaliseRouterOsSessions(hotspotRows, "hotspot").filter(
            (s) => s.username?.trim().toLowerCase() === wantedUsername,
          ),
        ];
        const live = normalised[0] ?? null;
        return {
          id: target.id,
          name: target.name,
          ok: true,
          error: null,
          session: live
            ? {
                accessType: live.accessType,
                ipAddress: live.ipAddress,
                macAddress: live.macAddress,
                uptimeSeconds: Number(live.seconds),
                bytesIn: live.bytesIn.toString(),
                bytesOut: live.bytesOut.toString(),
              }
            : null,
        };
      } catch (err) {
        return {
          id: target.id,
          name: target.name,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          session: null,
        };
      } finally {
        client.close();
      }
    }),
  );

  const connected = routers.some((r) => r.session !== null);
  const liveSession = routers.find((r) => r.session !== null)?.session ?? null;

  // Today's usage from the platform's own session log.
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const usageAgg = await withTenant(tenantId, (tx) =>
    tx.networkSessionLog.aggregate({
      where: { subscriberId: sub.id, startedAt: { gte: todayStart } },
      _sum: { bytesIn: true, bytesOut: true },
    }),
  );
  const todayBytesIn = usageAgg._sum.bytesIn?.toString() ?? "0";
  const todayBytesOut = usageAgg._sum.bytesOut?.toString() ?? "0";

  return json({ connected, session: liveSession, routers, today: { bytesIn: todayBytesIn, bytesOut: todayBytesOut } });
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;
  const tenantId = session.tenantId;
  const { id } = await params;

  const sub = await withTenant(tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        radiusUsername: true,
        radiusProvision: { select: { nasDeviceId: true } },
      },
    }),
  );

  if (!sub) {
    return NextResponse.json({ error: "Subscriber not found." }, { status: 404 });
  }

  const rows = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        nasName: true,
        coaPort: true,
        vendor: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        ipAddress: true,
      },
    }),
  );

  const targets = nasTargetsFrom(rows, tenantId);
  const scoped = sub.radiusProvision?.nasDeviceId
    ? targets.filter((t) => t.id === sub.radiusProvision!.nasDeviceId)
    : targets;

  const outcome = await withdrawAccess({
    nasDevices: scoped,
    radiusUsername: sub.radiusUsername,
    routerOs: routerOsCredentials(),
  });

  return json({
    ok: outcome.failures.length === 0,
    disconnected: outcome.disconnected,
    sessionsFound: outcome.sessionsFound,
    failures: outcome.failures,
  });
}