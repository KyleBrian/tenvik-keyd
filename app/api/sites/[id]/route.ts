/**
 * Change one place.
 *
 * WHAT THIS CHANGES
 *
 * The name, the region, the address and the timezone of a site. That is
 * all.
 *
 * The CODE IS NOT EDITABLE HERE, AND THAT IS ON PURPOSE
 *
 * The code is what appears on the router's own configuration and in the
 * site's URLs. It is the stable handle the platform uses to refer to a
 * place, and changing it under a live network means every router, every
 * invoice template and every saved view that quotes it has to be
 * rewritten at the same moment.
 *
 * The NAME is the other way round. The name is what the operator says
 * out loud — "the service in Utawala is down" — and it should be
 * changeable the moment the town is renamed, with no other consequence.
 *
 * So a place has a name that is changed whenever the operator wants, and
 * a code that stays.
 */

import { NextResponse } from "next/server";
import { json, seeOther } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { audit, auditContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * The body, whether it is JSON or a form post.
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

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return updateSite(request, { params });
}

/**
 * The same handler, for a form post.
 *
 * The console's forms are plain forms — they work without JavaScript and
 * survive a refresh — so the rename form posts rather than fetches. Both
 * verbs reach the same code, because both are the same action.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return updateSite(request, { params });
}

async function updateSite(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const { id } = await params;
  const body = await readBody(request);

  const name = String(body.name ?? "").trim();
  if (!name) {
    return json(
      { error: "invalid_request", message: "A place needs a name" },
      { status: 400 },
    );
  }

  const result = await withTenant(session.tenantId, async (tx) => {
    // The site is looked up inside the tenant's own scope, so a place
    // belonging to another operator is not found and cannot be changed.
    const site = await tx.site.findFirst({
      where: { id, tenantId: session.tenantId },
      select: { id: true, name: true, code: true },
    });

    if (!site) return null;

    const updated = await tx.site.update({
      where: { id: site.id },
      data: {
        name,
        ...(body.region !== undefined
          ? { region: String(body.region).trim() || null }
          : {}),
        ...(body.address !== undefined
          ? { address: String(body.address).trim() || null }
          : {}),
        ...(body.timezone !== undefined
          ? { timezone: String(body.timezone).trim() || "Africa/Nairobi" }
          : {}),
      },
      select: { id: true, name: true, code: true },
    });

    return { before: site, after: updated };
  });

  if (!result) {
    return json(
      {
        error: "not_found",
        message: "That place does not exist in this workspace",
      },
      { status: 404 },
    );
  }

  await audit(
    auditContext(session, request),
    "settings.updated",
    "site",
    result.after.id,
    { before: result.before, after: result.after },
  );

  // A form post came from the console, so it goes back to the console.
  // A JSON call came from an API client, so it gets JSON.
  if (
    !(request.headers.get("content-type") ?? "").includes("application/json")
  ) {
    return seeOther(
      new URL("/dashboard/sites/manage?saved=1", request.url),
    );
  }

  return json({ site: result.after });
}


/**
 * Delete a site without deleting the routers or subscriptions assigned to it.
 * Both relationships are detached in the same tenant-scoped transaction.
 * Site-local collector enrollments and runtime authorizations are removed
 * through the site's declared cascade relations.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const { id } = await params;
  const deleted = await withTenant(session.tenantId, async (tx) => {
    const site = await tx.site.findFirst({
      where: { id, tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        code: true,
        _count: { select: { routers: true, subscriptions: true } },
      },
    });
    if (!site) return null;

    await tx.nasDevice.updateMany({
      where: { tenantId: session.tenantId, siteId: site.id },
      data: { siteId: null },
    });
    await tx.subscription.updateMany({
      where: { tenantId: session.tenantId, siteId: site.id },
      data: { siteId: null },
    });
    await tx.site.delete({ where: { id: site.id } });

    return site;
  });

  if (!deleted) {
    return json(
      { error: "not_found", message: "That site does not exist in this workspace" },
      { status: 404 },
    );
  }

  await audit(
    auditContext(session, request),
    "site.deleted",
    "site",
    deleted.id,
    {
      before: {
        name: deleted.name,
        code: deleted.code,
        routers: deleted._count.routers,
        subscriptions: deleted._count.subscriptions,
      },
    },
  );

  return json({ deleted: true, site: { id: deleted.id, name: deleted.name } });
}
