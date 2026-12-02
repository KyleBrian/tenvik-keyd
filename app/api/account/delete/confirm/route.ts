import { auth0 } from "@/lib/auth0";
import { apiIdentity } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { consumeIdentityToken, issueIdentityToken } from "@/lib/auth/tokens";
import { seeOther } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Validate that Auth0 forced a fresh interactive login for the same linked
 * subject, then issue a separate short-lived, HttpOnly deletion approval.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const challengeToken = url.searchParams.get("token");
  const platformSession = await apiIdentity();
  const authSession = await auth0.getSession();

  if (!platformSession || !authSession?.user?.sub || !challengeToken) {
    return seeOther(new URL("/account?deleteError=reauth", request.url));
  }

  const identity = await getPrisma().identity.findUnique({
    where: { id: platformSession.identityId },
    select: { auth0UserId: true },
  });
  if (!identity?.auth0UserId || identity.auth0UserId !== authSession.user.sub) {
    return seeOther(new URL("/account?deleteError=identity", request.url));
  }

  const consumed = await consumeIdentityToken({
    token: challengeToken,
    purposes: ["delete_account_reauth"],
    identityId: platformSession.identityId,
  });
  if (!consumed || consumed.identityId !== platformSession.identityId) {
    return seeOther(new URL("/account?deleteError=expired", request.url));
  }

  const approval = await issueIdentityToken({
    identityId: platformSession.identityId,
    purpose: "delete_account_confirm",
    ttlMinutes: 5,
    requestedIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  });

  const response = seeOther(new URL("/account?delete=confirm", request.url));
  response.cookies.set("tenvik_delete_confirm", approval.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/account/delete",
    maxAge: 300,
  });
  return response;
}
