import { NextResponse } from "next/server";
import { apiStaff } from "@/lib/auth";
import { readSetupProgress } from "@/lib/console/setup-progress";

export const dynamic = "force-dynamic";

/**
 * The setup guide's state, for the dock.
 *
 * It is a separate endpoint rather than layout data because the dock is
 * decoration: a page should not wait on eight counts so it can draw a
 * badge in the corner.
 */
export async function GET() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const progress = await readSetupProgress(session.tenantId);
  return NextResponse.json(progress, {
    headers: { "cache-control": "private, no-store" },
  });
}
