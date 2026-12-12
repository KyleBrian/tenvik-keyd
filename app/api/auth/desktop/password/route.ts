import { NextResponse } from "next/server";
import {
  createSession,
  requestContext,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { recordLoginAttempt } from "@/lib/audit";
import { landingFor } from "@/lib/landing";
import { clientAddress, BUDGETS, limit } from "@/lib/rate-limit";
import {
  ensureAuth0Identity,
  Auth0IdentityConflict,
  chooseOrganisation,
  normaliseEmail,
  organisationsFor,
  recordOrganisationUse,
  staffFor,
} from "@/lib/identity";

export const dynamic = "force-dynamic";

/**
 * Password sign-in for the desktop app, inside its own window.
 *
 * The desktop used to sign in through the system browser and come back over
 * a `tenvik://` handoff. One broken link in that chain (the protocol
 * registration, the single-instance event, the verifier file, the two-minute
 * window) left the operator signed in to Auth0 but not to Tenvik, with a
 * message that named none of it.
 *
 * The desktop window already speaks to this origin, so it can post here
 * instead. Auth0 still owns the password: this exchanges it at Auth0's token
 * endpoint with the platform's own client, reads the verified profile from
 * the returned ID token, and then creates the same platform session the
 * browser bridge creates.
 *
 * Sign-up stays in the browser, because creating an account needs Auth0's
 * hosted pages (email verification, password rules, social sign-up).
 *
 * The Auth0 application must allow the Password grant, and the database
 * connection must allow the password grant too. When it does not, this
 * answers `password_grant_disabled` rather than pretending the password was
 * wrong.
 */
export async function POST(request: Request) {
  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const email = typeof body.email === "string" ? normaliseEmail(body.email) : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email.includes("@") || email.length > 254 || password.length < 1 || password.length > 200) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const limited = await limit(request, BUDGETS.login, { email });
  if (limited) return limited;

  const domain = process.env.AUTH0_DOMAIN;
  const clientId = process.env.AUTH0_CLIENT_ID;
  const clientSecret = process.env.AUTH0_CLIENT_SECRET;
  const ipAddress = clientAddress(request);
  const userAgent = request.headers.get("user-agent");

  if (!domain || !clientId || !clientSecret) {
    return NextResponse.json({ error: "sign_in_unavailable" }, { status: 503 });
  }

  let tokenResponse: Response;
  try {
    tokenResponse = await fetch(`https://${domain}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "password",
        username: email,
        password,
        client_id: clientId,
        client_secret: clientSecret,
        scope: "openid profile email",
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return NextResponse.json({ error: "sign_in_unavailable" }, { status: 503 });
  }

  if (!tokenResponse.ok) {
    const failure = (await tokenResponse.json().catch(() => ({}))) as {
      error?: string;
      error_description?: string;
    };
    const description = String(failure.error_description ?? "");
    const code = String(failure.error ?? "");

    await recordLoginAttempt({ email, ip: ipAddress, userAgent, ok: false, reason: code || "password_grant" });

    if (/grant type.*password.*not allowed|unauthorized_client/i.test(description) || code === "unauthorized_client") {
      return NextResponse.json({ error: "password_grant_disabled" }, { status: 503 });
    }
    if (/mfa|multifactor/i.test(description) || /mfa/i.test(code)) {
      return NextResponse.json({ error: "mfa_required" }, { status: 403 });
    }
    if (/verify/i.test(description)) {
      return NextResponse.json({ error: "email_unverified" }, { status: 403 });
    }

    return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const tokens = (await tokenResponse.json().catch(() => ({}))) as { id_token?: string };
  const claims = decodeIdToken(tokens.id_token);

  if (!claims?.sub || !claims.email) {
    return NextResponse.json({ error: "sign_in_unavailable" }, { status: 502 });
  }
  if (claims.email_verified === false) {
    await recordLoginAttempt({ email, ip: ipAddress, userAgent, ok: false, reason: "unverified" });
    return NextResponse.json({ error: "email_unverified" }, { status: 403 });
  }

  let identityId: string;
  try {
    identityId = await ensureAuth0Identity({
      auth0UserId: claims.sub,
      email: normaliseEmail(claims.email),
      fullName: claims.name ?? claims.email,
    });
  } catch (error) {
    if (error instanceof Auth0IdentityConflict) {
      return NextResponse.json({ error: "identity_conflict" }, { status: 409 });
    }
    throw error;
  }

  const organisations = await organisationsFor(identityId);
  const chosen = chooseOrganisation(organisations);

  if (!chosen) {
    const { token, expiresAt } = await createSession({
      identityId,
      platform: "desktop",
      userAgent,
      ipAddress,
    });
    await recordLoginAttempt({ email, ip: ipAddress, userAgent, ok: true });

    const response = NextResponse.json({
      token,
      expiresAt: expiresAt.toISOString(),
      redirectTo: "/organisations",
    });
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt));
    return response;
  }

  const staff = await staffFor(identityId, chosen.tenantId);
  if (!staff || staff.status !== "active") {
    await recordLoginAttempt({
      tenantId: chosen.tenantId,
      email,
      ip: ipAddress,
      userAgent,
      ok: false,
      reason: "disabled",
    });
    return NextResponse.json({ error: "organisation_inactive" }, { status: 403 });
  }

  const ctx = await requestContext();
  const { token, expiresAt } = await createSession({
    identityId,
    staffUserId: staff.id,
    tenantId: chosen.tenantId,
    platform: "desktop",
    ...ctx,
  });

  await recordOrganisationUse(identityId, chosen.tenantId);
  await recordLoginAttempt({
    tenantId: chosen.tenantId,
    email,
    ip: ipAddress,
    userAgent,
    ok: true,
  });

  const response = NextResponse.json({
    token,
    expiresAt: expiresAt.toISOString(),
    redirectTo: await landingFor(chosen.tenantId),
  });
  response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt));
  return response;
}

function decodeIdToken(idToken: string | undefined): {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
} | null {
  if (!idToken) return null;
  const parts = idToken.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = Buffer.from(parts[1]!, "base64url").toString("utf8");
    return JSON.parse(payload) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
  } catch {
    return null;
  }
}
