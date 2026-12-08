import { Auth0Client } from "@auth0/nextjs-auth0/server";

/**
 * Use the deployment's configured public origin for Auth0's callback URL.
 * APP_BASE_URL is deliberately configuration-driven: the application origin
 * belongs to the deployment, while AUTH0_DOMAIN identifies the Auth0 tenant.
 */
export const auth0AppBaseUrl = process.env.APP_BASE_URL;

export const auth0 = new Auth0Client({
  ...(auth0AppBaseUrl ? { appBaseUrl: auth0AppBaseUrl } : {}),
  signInReturnToPath: "/api/auth/bridge",
});
