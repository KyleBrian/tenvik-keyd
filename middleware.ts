import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest } from "next/server";
import { isProtected } from "@/lib/routes";
import { clerkEnabled } from "@/lib/clerk-config";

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
 *
 * WHY THIS IS WRAPPED IN clerkMiddleware()
 *
 * Clerk's `auth()` THROWS when `clerkMiddleware()` is not installed in the
 * middleware — and it throws whether or not Clerk is configured at all.
 *
 * The root layout mounts `ClerkProvider` when the Clerk keys are present,
 * and the provider reads the session during the server render. So without
 * this wrapper, adding Clerk keys took down EVERY page in the application —
 * including the customer portal, which has nothing to do with Clerk. The
 * symptom was "an error occurred in the Server Components render" on
 * pages nobody would expect to be affected.
 *
 * Clerk's own session is an ADDITION to the platform's, never a
 * replacement. The operator console signs operators in with its own
 * scrypt sessions, and the customer portal signs subscribers in with its
 * own SMS PIN. Both keep working whether or not Clerk is configured, and
 * a Clerk outage cannot take either of them down.
 */
function handle(req: NextRequest): NextResponse {
  const { pathname, searchParams } = req.nextUrl;

  /**
   * The hotspot portal.
   *
   * MikroTik redirects a customer to the operator's portal and appends
   * "/login" to whatever the router was told to use. So the portal has to
   * answer at that path, and there are two shapes of it:
   *
   *   /hotspot/<operator>/login   the operator pointed the router at the
   *                               portal by name
   *   /login?link-login=...        the operator pointed the router at the
   *                               bare domain, and the access point's
   *                               address is in the URL
   *
   * Both are rewritten to the portal itself, with the query string kept
   * intact — the query carries the destination and the access point's
   * address, and the portal needs both to hand the customer back.
   *
   * The operator's own sign-in page is at /login too, so the rewrite only
   * happens when the URL carries the markers of a captive portal. An
   * operator typing /login by hand is never redirected to a customer page.
   */
  const isCaptivePortal =
    searchParams.has("link-login") ||
    searchParams.has("dst") ||
    searchParams.has("link-orig");

  if (pathname === "/login" && isCaptivePortal) {
    return NextResponse.rewrite(new URL(`/hotspot${req.nextUrl.search}`, req.url));
  }

  const portalLogin = /^\/hotspot\/([^/]+)\/login$/.exec(pathname);
  if (portalLogin) {
    return NextResponse.rewrite(
      new URL(`/hotspot/${portalLogin[1]}${req.nextUrl.search}`, req.url),
    );
  }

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

/**
 * Clerk's middleware, only when Clerk is switched on.
 *
 * When it is not, the platform's own middleware runs exactly as it always
 * did — the same narrow matcher, the same cookie checks, no third party in
 * the path. That matters: a deployment that has never heard of Clerk must
 * not be able to break because Clerk's keys ended up in the environment.
 *
 * When Clerk IS switched on, its middleware is wrapped so that the
 * platform's own checks still run inside it, and so that a failure inside
 * Clerk's middleware falls back to the platform's handler rather than
 * taking the whole site down.
 */
const clerkHandler = clerkEnabled()
  ? clerkMiddleware((_auth, req: NextRequest) => handle(req))
  : null;

export default async function middleware(
  req: NextRequest,
  ctx: { waitUntil?: (p: Promise<unknown>) => void },
): Promise<NextResponse> {
  if (!clerkHandler) return handle(req);

  try {
    return await (clerkHandler as unknown as (
      req: NextRequest,
      ctx: unknown,
    ) => Promise<NextResponse>)(req, ctx);
  } catch {
    // Clerk is broken. The platform's own routes still work, so the site
    // keeps serving rather than going down with it.
    return handle(req);
  }
}

/**
 * The matcher.
 *
 * It is broad on purpose, and it has to be a static literal — Next.js reads
 * this at build time and refuses to evaluate a conditional.
 *
 * Why broad: Clerk reads the session during the server render of the root
 * layout, which wraps every page. If the middleware did not run on a path,
 * Clerk had no session state for it and threw. So the middleware runs
 * everywhere except the static asset directory, and the handler itself
 * decides what actually needs protecting.
 *
 * What is protected has not changed. `isProtected()` is the single source of
 * truth, the portal is public because it authenticates with its own PIN,
 * and the API answers 401 rather than redirecting.
 */
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
