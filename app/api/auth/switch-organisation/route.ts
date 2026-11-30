/**
 * Switch organisation.
 *
 * The person is already authenticated — the password was checked at
 * sign-in — and is now saying "put me in this organisation instead".
 *
 * The switch is NOT a way to get into an organisation the person does
 * not belong to. The membership is checked first, and the request is
 * refused if there is no active membership for the tenant they asked
 * for. This is the check that keeps a session from being a skeleton
 * key.
 *
 * IT WORKS FROM A TENANT-LESS SESSION
 *
 * A person who has signed up but has not joined an organisation has no
 * organisation to switch FROM, and they still need to get INTO one.
 * So the switch is made from the membership and the identity, not from
 * the session's current organisation — and the session it produces is
 * pinned to the new one.
 *
 * A NEW SESSION IS ISSUED, and the old one is revoked.
 *
 * That is deliberate. The session carries a tenant id and the
 * permission checks read it, so an organisation switch has to produce a
 * session that carries the NEW tenant. Reusing the old one and
 * rewriting its tenant id would leave a valid token pointing at an
 * organisation the person has already left.
 *
 * Revoking the old session means a tab that was open in the previous
 * organisation stops working rather than silently reading the new
 * organisation's data. The person is told to sign in again if they
 * want it back, and the audit trail records what happened.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { json } from "@/lib/http";
import {
  apiIdentity,
  createSession,
  requestContext,
  revokeSession,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
  ORGANISATION_COOKIE_NAME,
  organisationCookieOptions,
} from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { membershipFor, recordOrganisationUse, staffFor } from "@/lib/identity";
import { isOrganisationOperational } from "@/lib/organisations";
import { getPrisma } from "@/lib/db";

const Body = z.object({
  tenantId: z.string().uuid(),
});

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(
      { error: "invalid_body", message: "The body must be JSON" },
      { status: 400 },
    );
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "invalid_request", message: "A tenantId is required" },
      { status: 400 },
    );
  }

  const targetTenantId = parsed.data.tenantId;

  // Already there. No session churn for a no-op.
  if (targetTenantId === session.tenantId) {
    return json({ ok: true, tenantId: session.tenantId, switched: false });
  }

  // The membership check. Without it the endpoint would let a signed-in
  // person into any organisation in the platform by guessing an id.
  //
  // The membership is what grants access, so it is what is checked. The
  // staff row is then resolved from it — the staff row carries the ROLE,
  // and the role is per-organisation.
  const membership = await membershipFor(session.identityId, targetTenantId);

  if (!membership || membership.status !== "active") {
    return json(
      {
        error: "forbidden",
        message: "You are not a member of that organisation",
      },
      { status: 403 },
    );
  }

  const staff = await staffFor(session.identityId, targetTenantId);

  if (!staff || staff.status !== "active") {
    return json(
      {
        error: "forbidden",
        message: "Your access to that organisation is not active",
      },
      { status: 403 },
    );
  }

  const target = await getPrisma().tenant.findUnique({
    where: { id: targetTenantId },
    select: { slug: true, status: true },
  });
  if (!target || !isOrganisationOperational(target.status)) {
    return json(
      {
        error: "organisation_unavailable",
        message: "That organisation is archived and cannot be opened.",
      },
      { status: 403 },
    );
  }

  const ctx = await requestContext();

  try {
    const { token, expiresAt } = await createSession({
      identityId: session.identityId,
      staffUserId: staff.id,
      tenantId: targetTenantId,
      ...ctx,
    });

    // The old session is revoked AFTER the new one exists, so a failure
    // between the two does not sign the person out of everything.
    await revokeSession(session.sessionId);

    await getPrisma().staffUser.update({
      where: { id: staff.id },
      data: { lastLoginAt: new Date() },
    });

    // The organisation they have just used becomes the one they land in
    // next time, so the ordering stays true.
    await recordOrganisationUse(session.identityId, targetTenantId);

    const response = NextResponse.json({
      ok: true,
      tenantId: targetTenantId,
      switched: true,
    });
    response.cookies.set(
      SESSION_COOKIE_NAME,
      token,
      sessionCookieOptions(expiresAt),
    );

    // The choice is remembered in the platform's own cookie.
    //
    // It has to be, because the organisation a sign-in lands in has to
    // be the same one every time. Without this, the switch would last
    // until the next sign-in and then the person would be quietly moved
    // back.
    response.cookies.set(
      ORGANISATION_COOKIE_NAME,
      target.slug,
      organisationCookieOptions(),
    );

    return response;
  } catch (error) {
    console.error(
      `[auth] could not switch organisation: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return json(
      { error: "switch_failed", message: "Could not switch organisation" },
      { status: 500 },
    );
  }
}
