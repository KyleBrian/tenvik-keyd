/**
 * The sites.
 *
 * Westlands, Kisingi, Utawala — the places the operator has a presence.
 *
 * A site is a group of routers, and the subscribers served from them.
 * Everything the operator asks about a place is answered here:
 *
 *   - Which routers are there, and which of them are off.
 *   - How many PPPoE clients and how many hotspot clients.
 *   - How much revenue, from each access type.
 *   - How much traffic, and how it is trending.
 *   - Which subscriptions are due for renewal.
 *
 * WHY A SITE IS NOT A SUBSCRIBER'S ADDRESS
 *
 * Because an address is a string somebody typed. It can be spelled four
 * different ways, it can be out of date when somebody moves, and it
 * cannot be aggregated without guessing.
 *
 * The site is a column on the subscription and on the router, so every
 * number here is an exact aggregate rather than a fuzzy match.
 *
 * WHY A ROUTER THAT CANNOT BE REACHED IS STILL LISTED
 *
 * The operator put it exactly right: "we can't obviously access the
 * MikroTik, unless we are connected."
 *
 * So a router that is unreachable is ONLINE-OFFLINE, not absent. It is
 * registered, it is at a site, and it is not answering — and the site
 * says exactly that. The distinction matters: "Utawala's router is down"
 * and "there is no router at Utawala" are different problems with
 * different fixes, and a platform that collapses them into "no data"
 * cannot tell them apart.
 */


import { json, seeOther } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { estateOverview, siteTrend } from "@/lib/analytics/sites";
import { audit, auditContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * The sites, with their rollups.
 *
 * `?site=<id>` for one site. `?granularity=day|week|month` for the
 * trend.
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

  const url = new URL(request.url);
  const siteId = url.searchParams.get("site");
  const granularity = url.searchParams.get("granularity") ?? "month";
  const scope = (["day", "week", "month"] as const).includes(
    granularity as "day" | "week" | "month",
  )
    ? (granularity as "day" | "week" | "month")
    : "month";

  // The whole estate, with the attention list. This is the "overall
  // analysis" — every site side by side, and the things that are wrong.
  const estate = await estateOverview(session.tenantId);

  if (siteId) {
    const site = estate.sites.find((entry) => entry.id === siteId);

    if (!site) {
      return json(
        { error: "not_found", message: "That site does not exist" },
        { status: 404 },
      );
    }

    return json({
      site,
      trend: await siteTrend(session.tenantId, siteId, scope),
      attention: estate.attention.filter(
        (item) => item.siteId === siteId,
      ),
    });
  }

  return json({
    ...estate,
    trend: await siteTrend(session.tenantId, null, scope),
  });
}

/**
 * Read the body, whether it is JSON or a form post.
 *
 * A form post is read by content type, because a JSON body and a form
 * body are both "the request body" and only the header says which.
 */
async function readBody(
  request: Request,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    try {
      return (await request.json()) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  const form = await request.formData();
  const body: Record<string, unknown> = {};

  for (const [key, value] of form.entries()) {
    body[key] = typeof value === "string" ? value : value.name;
  }

  return body;
}

/**
 * Create a site, or change one.
 *
 * A site needs a name and a code. The code is what appears on the
 * router's configuration and in the site's own URLs, so it is short and
 * uppercase — and it is unique per tenant.
 */
export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  // The body may be JSON or a form post. The console uses a form post,
  // because a form post works without JavaScript, and the API clients
  // use JSON. Both are accepted rather than making one of them the
  // "real" one.
  const body = await readBody(request);

  const name = String(body.name ?? "").trim();
  const code = String(body.code ?? "").trim().toUpperCase();

  /** A console form post, as opposed to an API call. */
  const formPost = !(
    request.headers.get("content-type") ?? ""
  ).includes("application/json");

  if (!name || !code) {
    const message = "A site needs a name and a code";

    // A form post must go back to the console. A JSON error body would be
    // rendered by the browser as a page of raw JSON.
    if (formPost) {
      return seeOther(
        new URL(
          `/dashboard/sites/manage?error=${encodeURIComponent(message)}`,
          request.url,
        ),
      );
    }

    return json({ error: "invalid_request", message }, { status: 400 });
  }

  const existing = await withTenant(session.tenantId, (tx) =>
    tx.site.findFirst({
      where: { tenantId: session.tenantId, code },
      select: { id: true },
    }),
  );

  const site = await withTenant(session.tenantId, async (tx) => {
    if (existing) {
      return tx.site.update({
        where: { id: existing.id },
        data: {
          name,
          address: body.address ? String(body.address) : null,
          region: body.region ? String(body.region) : null,
          timezone: body.timezone ? String(body.timezone) : "Africa/Nairobi",
          isActive: body.isActive !== false,
        },
        select: { id: true, name: true, code: true },
      });
    }

    return tx.site.create({
      data: {
        tenantId: session.tenantId,
        name,
        code,
        address: body.address ? String(body.address) : null,
        region: body.region ? String(body.region) : null,
        timezone: body.timezone ? String(body.timezone) : "Africa/Nairobi",
        isActive: body.isActive !== false,
      },
      select: { id: true, name: true, code: true },
    });
  });

  await audit(
    auditContext(session, request),
    "settings.updated",
    "site",
    site.id,
    { after: { name: site.name, code: site.code } },
  );

  // A form post came from the console, so it goes back to the console.
  // A JSON call came from an API client, so it gets JSON.
  if (formPost) {
    return seeOther(
      new URL("/dashboard/sites/manage?saved=1", request.url),
    );
  }

  return json({ site });
}

/**
 * Attach a router to a site, or take it off one.
 *
 * The router is identified by its id. The site by its id. A router can
 * be on no site — it is still monitored, and it still appears in the
 * tenant's overall figures.
 */
export async function PUT(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  let body: { nasDeviceId?: string; siteId?: string | null };
  try {
    body = (await request.json()) as { nasDeviceId?: string; siteId?: string | null };
  } catch {
    return json(
      { error: "invalid_body", message: "The body must be JSON" },
      { status: 400 },
    );
  }

  if (!body.nasDeviceId) {
    return json(
      {
        error: "invalid_request",
        message: "A nasDeviceId is required",
      },
      { status: 400 },
    );
  }

  // The router and the site are both looked up inside the tenant's own
  // scope. A device from another operator is not found, so it cannot be
  // moved into this one's site.
  const result = await withTenant(session.tenantId, async (tx) => {
    const device = await tx.nasDevice.findFirst({
      where: { id: body.nasDeviceId, tenantId: session.tenantId },
      select: { id: true, name: true, siteId: true },
    });

    if (!device) {
      return { error: "That router does not exist" };
    }

    if (body.siteId) {
      const site = await tx.site.findFirst({
        where: { id: body.siteId, tenantId: session.tenantId },
        select: { id: true, name: true },
      });

      if (!site) {
        return { error: "That site does not exist" };
      }

      await tx.nasDevice.update({
        where: { id: device.id },
        data: { siteId: site.id },
      });

      return { device: device.id, site: site.name };
    }

    await tx.nasDevice.update({
      where: { id: device.id },
      data: { siteId: null },
    });

    return { device: device.id, site: null };
  });

  if ("error" in result) {
    return json(
      { error: "update_failed", message: result.error },
      { status: 409 },
    );
  }

  await audit(
    auditContext(session, request),
    "router.updated",
    "nas_device",
    body.nasDeviceId,
    { after: { siteId: body.siteId ?? null } },
  );

  return json(result);
}

/**
 * The subscribers at a site.
 *
 * The list the operator sees when they pick a town: the people on that
 * town's routers, their plan, their status and when their period ends.
 *
 * It is a page of rows rather than a summary, because the question the
 * operator is answering at this point is "who do I renew", and that
 * needs names.
 */
export async function DELETE(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const siteId = url.searchParams.get("site");
  const accessType = url.searchParams.get("accessType");
  const status = url.searchParams.get("status");

  const subscribers = await withTenant(session.tenantId, async (tx) =>
    tx.subscription.findMany({
      where: {
        tenantId: session.tenantId,
        ...(siteId ? { siteId } : {}),
        ...(accessType ? { accessType } : {}),
        ...(status ? { status } : {}),
      },
      include: {
        customer: { select: { fullName: true, accountNumber: true, phone: true } },
        plan: { select: { name: true, priceMinor: true, downloadKbps: true, uploadKbps: true } },
      },
      orderBy: [{ currentPeriodEnd: "asc" }],
      take: 500,
    }),
  );

  return json({
    subscribers: subscribers.map((subscription) => ({
      id: subscription.id,
      accountNumber: subscription.customer.accountNumber,
      customerName: subscription.customer.fullName,
      phone: subscription.customer.phone,
      planName: subscription.plan.name,
      priceMinor: subscription.plan.priceMinor,
      accessType: subscription.accessType,
      status: subscription.status,
      isTrial: subscription.isTrial,
      currentPeriodEnd: subscription.currentPeriodEnd,
      autoRenew: subscription.autoRenew,
    })),
  });
}
