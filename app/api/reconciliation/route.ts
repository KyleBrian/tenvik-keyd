import { NextResponse } from "next/server";
import { apiPermission } from "@/lib/auth";
import { paymentReconciliation } from "@/lib/console/insights";

export async function GET() {
  const auth = await apiPermission("viewBilling");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const buckets = await paymentReconciliation(auth.session.tenantId);

  return NextResponse.json({
    buckets: buckets.map((bucket) => ({
      ...bucket,
      amountMinor: bucket.amountMinor.toString(),
    })),
  });
}
