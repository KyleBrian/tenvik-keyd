import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { classifyDatabaseFailure } from "@/lib/db/diagnostics";
import { requestId, serviceUnavailable } from "@/lib/http";
import {
  getSession,
  renewSession,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Quietly slide the current Tenvik session's expiry while the application is
 * active. The database row and its revocation state remain authoritative.
 */
export async function POST(request: Request) {export async function POST(request: Request) {
  const id = requestId();
  try {
    const requestUrl = new URL(request.url);
    const origin = request.headers.get("origin");
    const fetchSite = request.headers.get("sec-fetch-site");
  
    if (
      origin !== requestUrl.origin ||
      fetchSite === "cross-site"
    ) {
      return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
    }
  
    const store = await cookies();
    const token = store.get(SESSION_COOKIE_NAME)?.value;
    if (!token) {
      return new NextResponse(null, {
        status: 204,
        headers: { "cache-control": "no-store" },
      });
    }
  
    const session = await getSession();
    if (!session) {
      const response = NextResponse.json(
        { authenticated: false },
        { status: 401, headers: { "cache-control": "no-store" } },
      );
      response.cookies.delete(SESSION_COOKIE_NAME);
      return response;
    }
  
    const expiresAt = await renewSession(session.sessionId, token);
    if (!expiresAt) {
      const response = NextResponse.json(
        { authenticated: false },
        { status: 401, headers: { "cache-control": "no-store" } },
      );
      response.cookies.delete(SESSION_COOKIE_NAME);
      return response;
    }
  
    const response = NextResponse.json(
      { authenticated: true, expiresAt: expiresAt.toISOString() },
      { headers: { "cache-control": "no-store" } },
    );
    response.cookies.set(
      SESSION_COOKIE_NAME,
      token,
      sessionCookieOptions(expiresAt),
    );
    return response;
  } catch (error) {
    return serviceUnavailable(classifyDatabaseFailure(error), id);
  }
}
