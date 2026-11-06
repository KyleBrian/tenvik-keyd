import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";

export async function GET() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const plans = await withTenant(session.tenantId, (tx) =>
    tx.plan.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { priceMinor: "asc" },
      include: { _count: { select: { subscriptions: true } } },
    }),
  );

  return json(plans);
}

/**
 * Mark a plan as sellable on the hotspot portal.
 *
 * The portal's shelf is a choice, not a rule: an operator might sell a
 * daily packet on the portal and keep the monthly plans for the office.
 * So the flag belongs to the plan and the operator sets it.
 */
export async function PUT(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("managePlans");
  if (!permitted.ok) {
    return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  }

  const body = (await req.json().catch(() => ({}))) as {
    planId?: unknown;
    isHotspot?: unknown;
  };

  const planId = typeof body.planId === "string" ? body.planId : "";
  if (!planId) {
    return json({ error: "which package?" }, { status: 400 });
  }
  if (typeof body.isHotspot !== "boolean") {
    return json({ error: "the shelf state is missing" }, { status: 400 });
  }
  const isHotspot: boolean = body.isHotspot;

  const plan = await withTenant(session.tenantId, (tx) =>
    tx.plan.findFirst({
      where: { id: planId, tenantId: session.tenantId },
      select: { id: true },
    }),
  );
  if (!plan) {
    return json({ error: "that package does not exist" }, { status: 404 });
  }

  const updated = await withTenant(session.tenantId, (tx) =>
    tx.plan.update({
      where: { id: plan.id },
      data: { isHotspot },
      select: { id: true, name: true, isHotspot: true },
    }),
  );

  return json(updated);
}
