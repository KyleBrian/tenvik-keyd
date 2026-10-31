/**
 * The RADIUS groups.
 *
 * A group carries the reply attributes shared by its members, so an
 * operator can set a plan's speed in one place and have every subscriber
 * on that plan inherit it.
 *
 * The groups existed as names long before they existed as rows. This
 * route is where they become real.
 */

import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  deleteRadiusGroup,
  groupAttributesFor,
  listRadiusGroups,
  syncRadiusGroup,
} from "@/lib/radius/groups";
import { resolveRadiusTarget } from "@/lib/radius/sync";
import { audit, auditContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * The groups, and what the plans want them to be.
 *
 * Both lists are shown, because the interesting question is always the
 * difference: which groups exist, what they carry, and what the plans say
 * they should carry.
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

  const target = await resolveRadiusTarget(session.tenantId);

  const plans = await withTenant(session.tenantId, (tx) =>
    tx.plan.findMany({
      where: { tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        radiusGroup: true,
        downloadKbps: true,
        uploadKbps: true,
        radiusVendor: true,
        isActive: true,
      },
      orderBy: { name: "asc" },
    }),
  );

  const groups = target.url
    ? await listRadiusGroups({
        tenantId: session.tenantId,
        radiusUrl: target.url,
        shared: target.shared,
      })
    : [];

  return json({
    radiusConfigured: Boolean(target.url),
    sharedDatabase: target.shared,
    groups,
    plans: plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      slug: plan.slug,
      radiusGroup: plan.radiusGroup,
      isActive: plan.isActive,
      desiredAttributes: groupAttributesFor({
        downloadKbps: plan.downloadKbps,
        uploadKbps: plan.uploadKbps,
        vendor: plan.radiusVendor,
      }),
    })),
  });
}

/**
 * Sync a plan's group.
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

  let body: { planId?: string };
  try {
    body = await request.json();
  } catch {
    return json(
      { error: "invalid_body", message: "The body must be JSON" },
      { status: 400 },
    );
  }

  if (!body.planId) {
    return json(
      {
        error: "invalid_request",
        message: "A planId is required",
      },
      { status: 400 },
    );
  }

  const plan = await withTenant(session.tenantId, (tx) =>
    tx.plan.findFirst({
      where: { id: body.planId, tenantId: session.tenantId },
      select: {
        id: true,
        name: true,
        radiusGroup: true,
        downloadKbps: true,
        uploadKbps: true,
        radiusVendor: true,
      },
    }),
  );

  if (!plan) {
    return json(
      { error: "not_found", message: "That plan does not exist" },
      { status: 404 },
    );
  }

  const target = await resolveRadiusTarget(session.tenantId);

  if (!target.url) {
    return json(
      {
        error: "radius_not_configured",
        message:
          "No FreeRADIUS database is configured for this deployment, so " +
          "the group cannot be written to one",
      },
      { status: 409 },
    );
  }

  const result = await syncRadiusGroup({
    tenantId: session.tenantId,
    planGroup: plan.radiusGroup,
    plan: {
      downloadKbps: plan.downloadKbps,
      uploadKbps: plan.uploadKbps,
      vendor: plan.radiusVendor,
    },
    radiusUrl: target.url,
    shared: target.shared,
  });

  if (!result.ok) {
    return json(
      {
        error: "radius_write_failed",
        message: result.reason ?? "The group could not be written",
      },
      { status: 502 },
    );
  }

  await audit(
    auditContext(session, request),
    "radius.group_created",
    "plan",
    plan.id,
    { after: { groupName: result.groupName } },
  );

  return json({
    ok: true,
    groupName: result.groupName,
    attributes: result.attributes,
  });
}

/**
 * Remove a group's attributes.
 */
export async function DELETE(request: Request) {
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

  const url = new URL(request.url);
  const planId = url.searchParams.get("planId");

  if (!planId) {
    return json(
      {
        error: "invalid_request",
        message: "A planId is required",
      },
      { status: 400 },
    );
  }

  const plan = await withTenant(session.tenantId, (tx) =>
    tx.plan.findFirst({
      where: { id: planId, tenantId: session.tenantId },
      select: { id: true, radiusGroup: true },
    }),
  );

  if (!plan) {
    return json(
      { error: "not_found", message: "That plan does not exist" },
      { status: 404 },
    );
  }

  const target = await resolveRadiusTarget(session.tenantId);

  if (!target.url) {
    return json(
      { error: "radius_not_configured", message: "No FreeRADIUS database is configured" },
      { status: 409 },
    );
  }

  const result = await deleteRadiusGroup({
    tenantId: session.tenantId,
    planGroup: plan.radiusGroup,
    radiusUrl: target.url,
    shared: target.shared,
  });

  return json({
    ok: result.ok,
    message:
      result.reason ?? `Removed the RADIUS group for ${plan.radiusGroup}`,
  });
}
