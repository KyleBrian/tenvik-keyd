import { Auth0Client } from "@auth0/nextjs-auth0/server";

/**
 * Auth0 owns the credential: sign-up, password, email verification and
 * password recovery. The platform only trusts a verified Auth0 profile,
 * and turns it into its own session in /api/auth/bridge.
 *
 * THE CALLBACK MUST RETURN TO THE HOST THAT STARTED THE SIGN-IN
 *
 * Auth0's transaction cookie is host-only. The cookie that carries the
 * state and the PKCE verifier is set on the host that answered
 * /auth/login, and it is not sent to any other host. So the callback has
 * to come back to that same host.
 *
 * A pinned base URL breaks that rule. When the deployment sets one, the
 * SDK sends every visitor to that one origin, even when they started on
 * an alias, a preview deployment or localhost. Auth0 then returns them to
 * the pinned host, where the transaction cookie does not exist, and the
 * sign-in fails at the callback with a state error.
 *
 * So the SDK is given the list of origins this application is served on.
 * It matches the origin of the incoming request against that list and
 * uses the request's own origin when there is a match. Any host that is
 * not in the list is refused rather than trusted, which matters because
 * the Host header is untrusted input.
 *
 * Every origin in this list must also be in the Auth0 application's
 * Allowed Callback URLs, with /auth/callback on the end.
 */
function configuredOrigins(): string[] {
  const candidates = [
    // The deployment's own address, when it has one.
    process.env.APP_BASE_URL,
    process.env.APP_URL,
    // Vercel adds these at build and run time.
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_BRANCH_URL
      ? `https://${process.env.VERCEL_BRANCH_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    // The two public hosts of this project. Both serve the same app, and
    // an operator may sign in on either one.
    "https://v0-tenvikisup.vercel.app",
    "https://tenvik-keyd.vercel.app",
    // Local development.
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3100",
    "http://127.0.0.1:3100",
  ];

  const origins = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      origins.add(new URL(candidate).origin);
    } catch {
      // One malformed value must not take sign-in down for the others.
    }
  }
  return [...origins];
}

export const auth0 = new Auth0Client({
  signInReturnToPath: "/api/auth/bridge",
  appBaseUrl: configuredOrigins(),
});
