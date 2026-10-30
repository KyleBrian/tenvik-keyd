import { NextResponse } from "next/server";
import { apiPermission } from "@/lib/auth";
import { attentionSummary, prioritise, attentionCount } from "@/lib/console/insights";

export async function GET() {
  const auth = await apiPermission("viewDashboard");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const items = prioritise(await attentionSummary(auth.session.tenantId));

  return NextResponse.json({
    items: items.map((item) => ({
      ...item,
      amountMinor: item.amountMinor.toString(),
    })),
    total: attentionCount(items),
  });
}
