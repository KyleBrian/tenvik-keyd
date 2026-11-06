import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { withTenant } from "@/lib/db";
import { enrollCollector } from "@/lib/network/discovery/collector";

export const dynamic = "force-dynamic";

/**
 * The collectors this operator runs.
 *
 * GET lists them. POST enrols a new one.
 *
 * THE TOKEN IS SHOWN EXACTLY ONCE
 *
 * The enrolment response is the only place the collector's token appears
 * in the clear, and it is the only way to copy it. Everywhere else the
 * platform stores the SHA-256 hash, so a database leak does not hand over
 * a working credential.
 *
 * A collector that has been enrolled but never checked in is "pending".
 * One that has checked in recently is "online". One that has not is
 * "offline" — which is worth knowing, because a collector that has not
 * checked in is a site the platform cannot see.
 */
export async function GET(request: Request) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const collectors = await withTenant(auth.session.tenantId, (tx) =>
    tx.siteCollector.findMany({
      where: { tenantId: auth.session.tenantId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        siteId: true,
        name: true,
        tokenPrefix: true,
        status: true,
        version: true,
        lastSeenAt: true,
        lastJobId: true,
        lastError: true,
        createdAt: true,
      },
    }),
  );

  const sites = await withTenant(auth.session.tenantId, (tx) =>
    tx.site.findMany({
      where: { tenantId: auth.session.tenantId },
      select: { id: true, name: true, code: true },
      orderBy: { name: "asc" },
    }),
  );

  return json({ collectors, sites });
}

export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const tenantId = auth.session.tenantId;

  const contentType = request.headers.get("content-type") ?? "";
  let siteId = "";
  let name = "";

  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    siteId = String(body.siteId ?? "").trim();
    name = String(body.name ?? "").trim();
  } else {
    const form = await request.formData();
    siteId = String(form.get("siteId") ?? "").trim();
    name = String(form.get("name") ?? "").trim();
  }

  if (!siteId) {
    return json(
      { error: "which site is this collector at?" },
      { status: 400 },
    );
  }

  if (!name) {
    return json({ error: "the collector needs a name" }, { status: 400 });
  }

  // The site must be this operator's own. A collector enrolled against
  // somebody else's site would report that site's devices into this
  // operator's console.
  const site = await withTenant(tenantId, (tx) =>
    tx.site.findFirst({
      where: { id: siteId, tenantId },
      select: { id: true, name: true },
    }),
  );

  if (!site) {
    return json({ error: "that site is not one of yours" }, { status: 404 });
  }

  const { collector, token } = await enrollCollector({
    tenantId,
    siteId,
    name,
  });

  // The token is in the response, and it is in the response only. It is
  // never stored in the clear and it is never returned again.
  return json(
    {
      collector: {
        id: collector.id,
        name: collector.name,
        siteId: collector.siteId,
        status: collector.status,
        tokenPrefix: collector.tokenPrefix,
      },
      token,
      note: "This token is shown once. Put it in the collector's configuration and keep it secret — it is the only thing that authorises it to report devices for this site.",
    },
    { status: 201 },
  );
}
