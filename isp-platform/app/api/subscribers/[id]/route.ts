import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const { id } = await params;
  const sub = await withTenant(session.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id, tenantId: session.tenantId },
      include: { customer: true, plan: true },
    }),
  );

  if (!sub) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return json(sub);
}
