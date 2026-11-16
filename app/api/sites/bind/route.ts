/**
 * Attach a router to a site.
 *
 * A separate endpoint from the sites route, because this is a
 * frequently repeated action — the operator moves routers between sites
 * as the network grows — and it deserves its own small, honest surface
 * rather than being folded into a general "update" endpoint where a
 * mistake could change something else.
 *
 * THE ONLY THING IT CHANGES IS THE SITE
 *
 * Attaching a router to a site does not touch the router's credentials,
 * its RADIUS secret, its provisioning, or its health. It changes one
 * column: which town the router serves.
 *
 * That is deliberate. The operator's mental model is "this router is
 * the Westlands router", and everything else about the router is a
 * separate concern with a separate screen. A form that changed several
 * things at once would eventually change one of them by accident.
 */

import { NextResponse } from "next/server";
import { seeOther } from "@/lib/http";
import { apiStaff, apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { audit, auditContext } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const form = await request.formData();
  const nasDeviceId = String(form.get("nasDeviceId") ?? "");
  const siteId = String(form.get("siteId") ?? "");

  if (!nasDeviceId) {
    return NextResponse.json(
      { error: "invalid_request", message: "A router is required" },
      { status: 400 },
    );
  }

  /**
   * The outcome, written out rather than inferred.
   *
   * Inferred, TypeScript normalises a union of object literals by handing
   * every member the other members' properties as optional-undefined, so
   * the success branch ends up declaring `error?: undefined` and an
   * `in` check cannot narrow it away. Declared, the union has no such
   * optional members and the narrowing works.
   */
  type BindResult =
    | { error: string }
    | { device: string; site: string | null };

  const result = await withTenant<BindResult>(
    session.tenantId,
    async (tx): Promise<BindResult> => {
      // The router is looked up inside the tenant's own scope, so a device
      // belonging to another operator is not found and cannot be moved.
      const device = await tx.nasDevice.findFirst({
        where: { id: nasDeviceId, tenantId: session.tenantId },
        select: { id: true, name: true, siteId: true },
      });

      if (!device) {
        return { error: "That router does not exist" };
      }

      // An empty site means "no site", which is a legitimate state: the
      // router is registered but the operator has not decided which town
      // it serves. It is still monitored.
      if (siteId) {
        const site = await tx.site.findFirst({
          where: { id: siteId, tenantId: session.tenantId },
          select: { id: true, name: true },
        });

        if (!site) {
          return { error: "That site does not exist" };
        }

        await tx.nasDevice.update({
          where: { id: device.id },
          data: { siteId: site.id },
        });

        return { device: device.name, site: site.name };
      }

      await tx.nasDevice.update({
        where: { id: device.id },
        data: { siteId: null },
      });

      return { device: device.name, site: null };
    },
  );

  if ("error" in result) {
    return seeOther(
      new URL(
        `/dashboard/sites/manage?error=${encodeURIComponent(result.error)}`,
        request.url,
      ),
    );
  }

  await audit(
    auditContext(session, request),
    "router.updated",
    "nas_device",
    nasDeviceId,
    { after: { siteId: siteId ? siteId : null } },
  );

  return seeOther(
    new URL("/dashboard/sites/manage?saved=1", request.url),
  );
}
