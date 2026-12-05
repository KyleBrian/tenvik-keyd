import { auth0 } from "@/lib/auth0";
import { auth0BridgeReturnTo, safeReturnTo } from "@/lib/return-to";

export const dynamic = "force-dynamic";

/**
 * A deliberate account-switch action. Local logout keeps the app in place;
 * this separate sign-in request asks Auth0 to show fresh credentials so the
 * operator can enter another account instead of silently reusing SSO.
 */
export async function GET(request: Request) {
  const next = safeReturnTo(new URL(request.url).searchParams.get("next"));
  return auth0.startInteractiveLogin(
    {
      returnTo: auth0BridgeReturnTo(next),
      authorizationParameters: {
        prompt: "login",
        max_age: 0,
      },
    },
    request,
  );
}
