import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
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
