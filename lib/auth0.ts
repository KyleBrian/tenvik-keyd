import { Auth0Client } from "@auth0/nextjs-auth0/server";

/**
 * Auth0 owns the credential: sign-up, password, email verification and
 * password recovery. The platform only trusts a verified Auth0 profile,
 * and turns it into its own session in /api/auth/bridge.
 */
export const auth0 = new Auth0Client({
  signInReturnToPath: "/api/auth/bridge",
});
