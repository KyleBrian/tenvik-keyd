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
 * The empty string is deliberate: it is a string, so the SDK does not
 * treat it as a list of allowed origins, and it is falsy, so the SDK does
 * not use it as the base URL. The SDK then derives the base URL from the
 * incoming request. Every callback host that visitors use must still be
 * registered in the Auth0 application's Allowed Callback URLs.
 */
export const auth0 = new Auth0Client({
  signInReturnToPath: "/api/auth/bridge",
  appBaseUrl: "",
});
