import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { classifyDatabaseFailure } from "@/lib/db/diagnostics";
import { requestId, serviceUnavailable } from "@/lib/http";

/** Current session details. Used by the client to confirm who is signed in. */
export async function GET(req: Request) {
  const id = requestId();
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }
    return NextResponse.json({
      authenticated: true,
      staffUserId: session.staffUserId,
      tenantId: session.tenantId,
      tenantName: session.tenantName,
      email: session.email,
      fullName: session.fullName,
      role: session.role,
    });
  } catch (error) {
    // A session cookie with no database behind it is a 503, not a 401. A 401
    // would tell the client to sign in again, which does not help when the
    // server is the problem.
    return serviceUnavailable(classifyDatabaseFailure(error), id);
  }
}
