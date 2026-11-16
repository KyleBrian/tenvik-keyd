/**
 * Move a router to a place.
 *
 * THE ONLY THING THIS CHANGES IS THE PLACE
 *
 * Moving a router between sites does not touch its credentials, its
 * RADIUS secret, its provisioning or its health. It changes one column:
 * which town the router serves.
 *
 * That is deliberate. The operator's mental model is "this router is the
 * Westlands router", and everything else about the router is a separate
 * concern with a separate screen. A form that changed several things at
 * once would eventually change one of them by accident.
 *
 * WHY IT IS A FORM POST AND NOT A FETCH
 *
 * Because it is an ordinary thing an operator does — put a router in its
 * place — and a form post works without JavaScript, survives a refresh,
 * and can be reached from three different screens. The console's
 * convention for this kind of change is a form that posts and comes back.
 */

import { NextResponse } from "next/server";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { audit, auditContext } from "@/lib/audit";
import { seeOther } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(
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

  const form = await request.formData();
  const siteId = String(form.get("siteId") ?? "");
  const returnTo = String(form.get("returnTo") ?? "/dashboard/network");

  /**
   * The outcome, written out rather than inferred.
   *
   * Declared, so the union has no optional members and the `in` check
   * narrows it. See the note on the sibling bind endpoint.
   */
  type MoveResult =
    | { error: string }
    | { device: string; site: string | null };

  const result = await withTenant<MoveResult>(
    session.tenantId,
    async (tx): Promise<MoveResult> => {
      // The router is looked up inside the tenant's own scope, so a
      // device belonging to another operator is not found and cannot be
      // moved.
      const device = await tx.nasDevice.findFirst({
        where: { id, tenantId: session.tenantId },
        select: { id: true, name: true, siteId: true },
      });

      if (!device) {
        return { error: "That router does not exist" };
      }

      // An empty place means "no place". It is a legitimate state: the
      // router is registered and the operator has not decided which town
      // it serves. It is still monitored.
      if (siteId) {
        const site = await tx.site.findFirst({
          where: { id: siteId, tenantId: session.tenantId },
          select: { id: true, name: true },
        });

        if (!site) {
          return { error: "That place does not exist" };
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
        `${returnTo}?error=${encodeURIComponent(result.error)}`,
        request.url,
      ),
    );
  }

  await audit(
    auditContext(session, request),
    "router.updated",
    "nas_device",
    id,
    { after: { siteId: siteId || null } },
  );

  return seeOther(new URL(`${returnTo}?saved=1`, request.url));
}
