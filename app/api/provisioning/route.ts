import { NextResponse } from "next/server";
import { apiPermission } from "@/lib/auth";
import { provisioningHealth } from "@/lib/console/insights";

export async function GET() {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const states = await provisioningHealth(auth.session.tenantId);

  return NextResponse.json({ states });
}
