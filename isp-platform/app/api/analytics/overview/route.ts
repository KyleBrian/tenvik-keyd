import { NextResponse } from "next/server";
import { apiStaff } from "@/lib/auth";
import { getOverview } from "@/lib/data";

export async function GET() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const overview = await getOverview(session);

  // bigint is not JSON-serialisable, so convert to strings.
  return NextResponse.json({
    ...overview,
    mrrMinor: overview.mrrMinor.toString(),
    arpuMinor: overview.arpuMinor.toString(),
    outstandingMinor: overview.outstandingMinor.toString(),
    arrears: overview.arrears.map((b) => ({
      ...b,
      amountMinor: b.amountMinor.toString(),
    })),
    revenueByPlan: overview.revenueByPlan.map((r) => ({
      ...r,
      mrrMinor: r.mrrMinor.toString(),
    })),
  });
}
