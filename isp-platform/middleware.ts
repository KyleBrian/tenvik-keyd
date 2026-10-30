import { NextResponse, type NextRequest } from "next/server";
import { isProtected } from "@/lib/routes";

/**
 * Edge middleware performs a cheap cookie-presence check and redirects
 * unauthenticated traffic away from protected pages.
 *
 * It deliberately does NOT verify the session token. Edge runtime cannot reach
 * the database, and a JWT-style check would make sessions non-revocable. The
 * authoritative check runs server-side in requireStaff(), which the protected
 * layout calls before any data is read.
 *
 * The two layers together mean: no protected page ever renders for an
 * unauthenticated visitor, and no data is ever read without a verified session.
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname === "/operator/onboarding") {
    const hasClerkCookie = req.cookies.has("__session") || req.cookies.has("__client");
    if (!hasClerkCookie) return NextResponse.redirect(new URL("/login", req.url));
    return NextResponse.next();
  }

  if (!isProtected(pathname)) return NextResponse.next();

  const hasCookie =
    req.cookies.has("isp_session") ||
    req.cookies.has("__session") ||
    req.cookies.has("__client");
  if (hasCookie) return NextResponse.next();

  // An API caller wants a status code it can branch on, not an HTML login
  // page it has to parse. A redirect to /login would come back as 307 and
  // a JSON client would choke on the body.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "unauthorised" },
      { status: 401 },
    );
  }

  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("next", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/api/subscribers/:path*",
    "/api/plans/:path*",
    "/api/subscriptions/:path*",
    "/api/payments/stk/initiate",
    "/api/network/:path*",
    "/api/trial/:path*",
    "/api/jobs/:path*",
    "/api/analytics/:path*",
  ],
};
