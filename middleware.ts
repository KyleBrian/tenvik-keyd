import { NextResponse, type NextRequest } from "next/server";
import { isProtected } from "@/lib/routes";
import { auth0 } from "@/lib/auth0";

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
 * THE SESSION COOKIE IS THE ONLY ONE THAT MATTERS
 *
 * The platform's session is a database row, and the cookie carries a
 * token that is looked up in it. The token is revocable at any moment,
 * which a stateless token is not.
 *
 * A session with no organisation in it is a REAL session — it is what
 * somebody who has signed up and has not joined an organisation has —
 * and the pages it can reach (/organisations, /account, an invitation)
 * check the session themselves. The middleware does not need to know the
 * difference: the cookie is there either way, and the authoritative
 * check is server-side.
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

  if (!isProtected(pathname)) return NextResponse.next();

  if (req.cookies.has("isp_session")) return NextResponse.next();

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
 * A failed Auth0 round trip goes back to the sign-in page, not to a 500.
 *
 * The SDK answers /auth/callback with a plain-text error when the
 * transaction cookie is missing or stale — a bookmark, a second tab, an
 * expired attempt, or a host that Auth0 is not configured to return to.
 * That page tells the operator nothing and cannot be retried. So every
 * failure on the Auth0 routes becomes the sign-in page with a sentence
 * that says what to do: sign in again.
 */
function backToSignIn(
  req: NextRequest,
  failed?: NextResponse,
): NextResponse {
  const url = new URL("/login", req.url);
  url.searchParams.set(
    "error",
    "That sign-in attempt did not finish. Sign in again to continue.",
  );
  const redirect = NextResponse.redirect(url);

  // Keep the cookies the SDK wanted to clear, so a stale transaction is
  // not carried into the next attempt.
  for (const cookie of failed?.cookies.getAll() ?? []) {
    redirect.cookies.set(cookie);
  }
  return redirect;
}

async function authRoute(req: NextRequest): Promise<NextResponse> {
  try {
    const response = await auth0.middleware(req);
    if (response.status >= 400) return backToSignIn(req, response);
    return response;
  } catch {
    return backToSignIn(req);
  }
}

export default async function middleware(
  req: NextRequest,
): Promise<NextResponse> {
  if (req.nextUrl.pathname.startsWith("/auth/")) {
    return authRoute(req);
  }
  return handle(req);
}

/**
 * The matcher.
 *
 * It is broad on purpose, and it has to be a static literal — Next.js reads
 * this at build time and refuses to evaluate a conditional.
 *
 * Why broad: the root layout reads the session during the server render,
 * which wraps every page. If the middleware did not run on a path, the
 * session state was not there for it. So the middleware runs everywhere
 * except the static asset directory, and the handler itself decides
 * what actually needs protecting.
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
