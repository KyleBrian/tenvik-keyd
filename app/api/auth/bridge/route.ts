import { cookies } from "next/headers";
import { auth0 } from "@/lib/auth0";
import {
  createNativeHandoff,
  validNativeState,
  validPkceChallenge,
} from "@/lib/native-auth";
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

const NATIVE_INTENT_COOKIE = "tenvik_native_login";

type NativeIntent = {
  platform: "desktop" | "android";
  challenge: string;
  state: string;
};

async function nativeIntent(): Promise<NativeIntent | null> {
  const raw = (await cookies()).get(NATIVE_INTENT_COOKIE)?.value;
  if (!raw) return null;

  try {
    const value = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Partial<NativeIntent>;

    if (
      (value.platform !== "desktop" && value.platform !== "android") ||
      typeof value.challenge !== "string" ||
      !validPkceChallenge(value.challenge) ||
      typeof value.state !== "string" ||
      !validNativeState(value.state)
    ) {
      return null;
    }

    return value as NativeIntent;
  } catch {
    return null;
  }
}

function nativeCallback(code: string, state: string): URL {
  const callback = new URL("tenvik://auth/callback");
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", state);
  return callback;
}

function clearNativeIntent(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.append(
    "Set-Cookie",
    `${NATIVE_INTENT_COOKIE}=; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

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
  const native = await nativeIntent();

  const organisations = await organisationsFor(identityId);
  const chosen = chooseOrganisation(
    organisations,
    await requestedOrganisationSlug(),
  );

  if (!chosen) {
    await recordLoginAttempt({ email, ip, userAgent, ok: true });

    if (native) {
      const code = await createNativeHandoff({
        identityId,
        challenge: native.challenge,
        state: native.state,
        platform: native.platform,
        tenantId: null,
        staffUserId: null,
      });
      return clearNativeIntent(seeOther(nativeCallback(code, native.state)));
    }

    const { token, expiresAt } = await createSession({ identityId, ...ctx });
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

  if (native) {
    const code = await createNativeHandoff({
      identityId,
      challenge: native.challenge,
      state: native.state,
      platform: native.platform,
      tenantId: chosen.tenantId,
      staffUserId: staff.id,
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

    return clearNativeIntent(seeOther(nativeCallback(code, native.state)));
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
