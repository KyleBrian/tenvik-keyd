import { Auth0Client } from "@auth0/nextjs-auth0/server";

/**
 * The production deployment has one public origin. Pinning Auth0 to it keeps
 * the transaction cookie and /auth/callback on the same host, even when a
 * visitor opens an older Vercel alias.
 *
 * Preview deployments and local development keep their own origin so preview
 * authentication remains isolated.
 */
export const auth0AppBaseUrl =
  process.env.VERCEL_ENV === "production"
    ? "https://tenvik-keyd.vercel.app"
    : process.env.APP_BASE_URL;

/**
 * Auth0 owns the credential: sign-up, password, email verification and
 * password recovery. The platform only trusts a verified Auth0 profile,
 * and turns it into its own session in /api/auth/bridge.
 */
export const auth0 = new Auth0Client({
  ...(auth0AppBaseUrl ? { appBaseUrl: auth0AppBaseUrl } : {}),
  signInReturnToPath: "/api/auth/bridge",
});
