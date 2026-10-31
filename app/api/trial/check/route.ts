import { NextResponse } from "next/server";
import { apiStaff } from "@/lib/auth";
import { expireTrials } from "@/lib/billing/trial-expiry";

/**
 * Expire trials that have run out.
 *
 * Two endings: convert (collect the first payment) or suspend. Suspension
 * must actively disconnect the session — removing the RADIUS reply attributes
 * only stops the next login, which leaves a customer on a free trial
 * indefinitely by simply never reconnecting.
 */
export async function POST() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const result = await expireTrials(session.tenantId, new Date());

  return NextResponse.json(result);
}
