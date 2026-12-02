import { auth0 } from "@/lib/auth0";
import {
  createSession,
  requestContext,
  requestedOrganisationSlug,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { recordLoginAttempt } from "@/lib/audit";
import { getPrisma } from "@/lib/db";
import { landingFor } from "@/lib/landing";
import { seeOther } from "@/lib/http";
import { clientAddress } from "@/lib/rate-limit";
import { safeReturnTo } from "@/lib/return-to";
import {
  chooseOrganisation,
  Auth0IdentityConflict,
  ensureAuth0Identity,
  normaliseEmail,
  organisationsFor,
  recordOrganisationUse,
  staffFor,
} from "@/lib/identity";

export const dynamic = "force-dynamic";

function signInFailure(req: Request, message: string, next: string | null) {
  const url = new URL("/login", req.url);
  url.searchParams.set("error", message);
  if (next) url.searchParams.set("next", next);
  return seeOther(url);
}

function phoneOnboardingUrl(req: Request, next: string | null): URL {
  const url = new URL("/onboarding/phone", req.url);
  if (next) url.searchParams.set("next", next);
  return url;
}

/**
 * Turns a verified Auth0 sign-in into the platform session.
 *
 * Auth0 has already checked the password. This route refuses anything
 * Auth0 has not verified, links the person to the identity by their
 * verified email, and then applies the platform's organisation rules.
 */
export async function GET(req: Request) {
  const next = safeReturnTo(new URL(req.url).searchParams.get("next"));
  const auth = await auth0.getSession();
  const user = auth?.user;

  if (!user?.email || !user.sub) {
    return seeOther(new URL("/login", req.url));
  }

  if (!user.email_verified) {
    return signInFailure(
      req,
      "Verify your email address first. Check your inbox for the link, then sign in again.",
      next,
    );
  }

  const email = normaliseEmail(user.email);
  const ip = clientAddress(req);
  const userAgent = req.headers.get("user-agent");
  let identityId: string;
  try {
    identityId = await ensureAuth0Identity({
      auth0UserId: user.sub,
      email,
      fullName: user.name ?? email,
    });
  } catch (error) {
    if (error instanceof Auth0IdentityConflict) {
      return signInFailure(req, error.message, next);
    }
    throw error;
  }

  const identity = await getPrisma().identity.findUnique({
    where: { id: identityId },
    select: { phone: true },
  });
  if (!identity?.phone) {
    return seeOther(phoneOnboardingUrl(req, next));
  }

  const ctx = await requestContext();

  const organisations = await organisationsFor(identityId);
  const chosen = chooseOrganisation(
    organisations,
    await requestedOrganisationSlug(),
  );

  if (!chosen) {
    const { token, expiresAt } = await createSession({ identityId, ...ctx });
    await recordLoginAttempt({ email, ip, userAgent, ok: true });

    const res = seeOther(new URL(next ?? "/organisations", req.url));
    res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt));
    return res;
  }

  const staff = await staffFor(identityId, chosen.tenantId);
  if (!staff || staff.status !== "active") {
    await recordLoginAttempt({
      tenantId: chosen.tenantId,
      email,
      ip,
      userAgent,
      ok: false,
      reason: "disabled",
    });
    return signInFailure(
      req,
      "Your access to that organisation is not active.",
      next,
    );
  }

  const { token, expiresAt } = await createSession({
    identityId,
    staffUserId: staff.id,
    tenantId: chosen.tenantId,
    ...ctx,
  });

  await getPrisma().staffUser.update({
    where: { id: staff.id },
    data: { lastLoginAt: new Date() },
  });
  await recordOrganisationUse(identityId, chosen.tenantId);
  await recordLoginAttempt({
    tenantId: chosen.tenantId,
    email,
    ip,
    userAgent,
    ok: true,
  });

  const res = seeOther(
    new URL(next ?? (await landingFor(chosen.tenantId)), req.url),
  );
  res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt));
  return res;
}
