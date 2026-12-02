import { auth0 } from "@/lib/auth0";
import { apiIdentity } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { issueIdentityToken } from "@/lib/auth/tokens";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Start a fresh Auth0 login before account deletion. The short-lived token
 * binds the return trip to the currently signed-in Tenvik identity.
 */
export async function GET(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const identity = await getPrisma().identity.findUnique({
    where: { id: session.identityId },
    select: { auth0UserId: true },
  });
  if (!identity?.auth0UserId) {
    return json(
      { error: "auth0_link_missing", message: "Sign in again before deleting this account." },
      { status: 409 },
    );
  }

  const challenge = await issueIdentityToken({
    identityId: session.identityId,
    purpose: "delete_account_reauth",
    ttlMinutes: 5,
    requestedIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  });

  const returnTo = `/api/account/delete/confirm?token=${encodeURIComponent(challenge.token)}`;
  return auth0.startInteractiveLogin(
    {
      returnTo,
      authorizationParameters: {
        prompt: "login",
        max_age: 0,
      },
    },
    request,
  );
}
