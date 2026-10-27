import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";

export async function GET() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const subs = await withTenant(session.tenantId, (tx) =>
    tx.subscription.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { currentPeriodEnd: "asc" },
      take: 200,
      include: { customer: true, plan: true },
    }),
  );

  return json(subs);
}
