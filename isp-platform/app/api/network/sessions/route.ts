import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";

/** Live sessions as reported by RADIUS accounting. */
export async function GET() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const rollups = await withTenant(session.tenantId, (tx) =>
    tx.usageRollup.findMany({
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
  );

  return json({ sessions: rollups });
}
