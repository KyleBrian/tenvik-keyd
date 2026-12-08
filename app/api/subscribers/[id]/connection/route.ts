import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { nasTargetsFrom } from "@/lib/network/nas";
import { scanRouter } from "@/lib/network/scan";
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

  const routers = await Promise.all(
    scoped.map(async (target) => {
      const row = rows.find((r) => r.id === target.id)!;
      const username = target.routerUsername ?? process.env.ROUTEROS_USER ?? null;
      const password = target.routerPassword ?? process.env.ROUTEROS_PASSWORD ?? null;
      if (!username || !password) {
        return { id: target.id, name: target.name, ok: false, error: "no RouterOS credentials", session: null };
      }
      const scan = await scanRouter({
        host: row.ipAddress ?? row.nasName,
        username,
        password,
        radiusIp: row.radiusServerIp ?? tenant?.radiusServerIp ?? null,
        timeoutMs: 8000,
      });
      const matches = scan.sessions.filter((s) =>
        s.username?.trim().toLowerCase() === sub.radiusUsername.trim().toLowerCase(),
      );
      const live = matches[0] ?? null;
      return {
        id: target.id,
        name: target.name,
        ok: scan.ok,
        error: scan.error,
        session: live
          ? {
              accessType: live.accessType,
              ipAddress: live.ipAddress,
              macAddress: live.macAddress,
              uptimeSeconds: live.uptimeSeconds,
              bytesIn: live.bytesIn,
              bytesOut: live.bytesOut,
            }
          : null,
      };
    }),
  );

  const connected = routers.some((r) => r.session !== null);
  const liveSession = routers.find((r) => r.session !== null)?.session ?? null;

  return json({ connected, session: liveSession, routers });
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