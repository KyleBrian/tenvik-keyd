import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { revokeSession, SESSION_COOKIE_NAME, getSession } from "@/lib/auth";

export async function POST(req: Request) {
  const session = await getSession();
  if (session) {
    // Revoke server-side so the token is dead immediately, not merely
    // forgotten by the browser.
    await revokeSession(session.sessionId);
  }

  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);

  return NextResponse.redirect(new URL("/login", req.url));
}
