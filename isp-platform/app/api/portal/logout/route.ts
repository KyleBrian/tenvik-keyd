import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getPortalSession,
  PORTAL_SESSION_COOKIE,
  revokePortalSession,
} from "@/lib/portal/session";

/**
 * Sign the customer out.
 *
 * The session is revoked server-side so the token is dead immediately, not
 * merely forgotten by the browser. A portal token is a credential; leaving
 * it valid until it expires would mean a shared computer keeps access.
 */
export async function POST(req: Request) {
  const session = await getPortalSession();
  if (session) {
    await revokePortalSession(session.sessionId, session.tenantId);
  }

  const store = await cookies();
  store.delete(PORTAL_SESSION_COOKIE);

  return NextResponse.redirect(new URL("/portal/login", req.url));
}
