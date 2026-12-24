import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { nasTargetsFrom } from "@/lib/network/nas";
import { directRouterAccessFailure } from "@/lib/network/router-target";
import { withdrawAccess } from "@/lib/worker/handlers/billing";
import { routerOsCredentials } from "@/lib/worker/handlers/billing";
import type { RouterOsReply } from "@/lib/network/routeros";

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
        apiPort: true,
        vendor: true,
        radiusServerIp: true,
        radiusSecret: true,
        routerUsername: true,
        routerPassword: true,
        ipAddress: true,
      },
    }),
  );

  const targets = nasTargetsFrom(rows, tenantId);
  const scoped =
    sub.radiusProvision?.nasDeviceId
      ? targets.filter((t) => t.id === sub.radiusProvision!.nasDeviceId)
      : targets;

  // A subscription that has not been provisioned has no RADIUS username,
  // so it can never hold a live RADIUS session. Guard against null/blank
  // rather than crashing on `.trim()`.
  const rawUsername = (sub.radiusUsername ?? "").trim();
  if (!rawUsername) {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const usageAgg = await withTenant(tenantId, (tx) =>
      tx.networkSessionLog.aggregate({
        where: { subscriberId: sub.id, startedAt: { gte: todayStart } },
        _sum: { bytesIn: true, bytesOut: true },
      }),
    );
    return json({
      connected: false,
      session: null,
      routers: [],
      today: {
        bytesIn: usageAgg._sum.bytesIn?.toString() ?? "0",
        bytesOut: usageAgg._sum.bytesOut?.toString() ?? "0",
      },
    });
  }
  const wantedUsername = rawUsername.toLowerCase();

  const routers = await Promise.all(
    scoped.map(async (target) => {
      const row = rows.find((r) => r.id === target.id)!;
      const connectorBlock = await directRouterAccessFailure(tenantId, target.id);
      if (connectorBlock) {
        return {
          id: target.id,
          name: target.name,
          ok: false,
          error: connectorBlock.error,
          session: null,
        };
      }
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
        let pppRows: RouterOsReply[];
        let hotspotRows: RouterOsReply[];
        // RouterOS query words are length-prefixed binary, so most
        // characters are safe. The `=` and `?` characters are query
        // metacharacters, so a username containing them is matched via
        // the full scan + client-side filter instead of the targeted
        // filter, which could otherwise mis-parse the value.
        const filterSafe = !/[=?]/.test(rawUsername);
        try {
          if (filterSafe) {
            pppRows = await client.command(["/ppp/active/print", `?name=${rawUsername}`]);
            hotspotRows = await client.command(["/ip/hotspot/active/print", `?name=${rawUsername}`]);
          } else {
            throw new Error("username contains query metacharacters");
          }
        } catch {
          // The `?name=` query form is not supported by every RouterOS
          // version (or the username contains query metacharacters).
          // Fall back to the full active-session scan and filter
          // client-side so a connected subscriber is never reported
          // offline just because the filter threw.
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
        apiPort: true,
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

  const connectorBlocks = await Promise.all(
    scoped.map(async (target) => ({
      target,
      failure: await directRouterAccessFailure(tenantId, target.id),
    })),
  );
  const blocked = connectorBlocks.filter((item) => item.failure !== null);
  const directTargets = connectorBlocks
    .filter((item) => item.failure === null)
    .map((item) => item.target);
  const outcome = await withdrawAccess({
    tenantId,
    nasDevices: directTargets,
    radiusUsername: sub.radiusUsername,
    routerOs: routerOsCredentials(),
  });
  const failures = [
    ...blocked.map(({ target, failure }) => `${target.name}: ${failure!.error}`),
    ...outcome.failures,
  ];

  return json({
    ok: failures.length === 0,
    disconnected: outcome.disconnected,
    sessionsFound: outcome.sessionsFound,
    failures,
  });
}