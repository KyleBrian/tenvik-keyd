import { NextResponse } from "next/server";
import { apiPermission } from "@/lib/auth";
import { planEconomics } from "@/lib/console/insights";

export async function GET() {
  const auth = await apiPermission("viewBilling");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const plans = await planEconomics(auth.session.tenantId);

  return NextResponse.json({
    plans: plans.map((plan) => ({
      ...plan,
      mrrMinor: plan.mrrMinor.toString(),
      collectedMinor: plan.collectedMinor.toString(),
      arpaMinor: plan.arpaMinor.toString(),
      arrearsMinor: plan.arrearsMinor.toString(),
    })),
  });
}
