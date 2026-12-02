import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { platformContext } from "@/lib/audit";
import {
  consumeIdentityToken,
  getConsumedIdentityToken,
  hasConsumedIdentityToken,
} from "@/lib/auth/tokens";
import { getPrisma } from "@/lib/db";
import { updateAuth0UserEmail } from "@/lib/auth0-management";
import { otherEmailChangePurpose, parseEmailChangePayload } from "@/lib/email-change";

export const dynamic = "force-dynamic";

const Body = z.object({
  token: z.string().trim().min(10),
});

/**
 * Record one independent mailbox proof. The change is applied only when the
 * matching proof for the other mailbox has also been consumed.
 */
export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised", message: "Sign in to confirm the change." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_request", message: "That link is incomplete." }, { status: 400 });
  }

  const purposes = ["change_email_old", "change_email_new"] as const;
  const proof = await consumeIdentityToken({
    token: parsed.data.token,
    purposes: [...purposes],
    identityId: session.identityId,
  }) ?? await getConsumedIdentityToken({
    token: parsed.data.token,
    purposes: [...purposes],
    identityId: session.identityId,
  });
  if (!proof) {
    return json({ error: "invalid_token", message: "That verification link has expired or is not valid for this account." }, { status: 400 });
  }
  if (proof.identityId !== session.identityId) {
    return json({ error: "forbidden", message: "That link is not for this account. Sign in to the account that requested the change." }, { status: 403 });
  }

  const payload = parseEmailChangePayload(proof.payload);
  if (!payload) {
    return json({ error: "invalid_token", message: "That verification link is not valid." }, { status: 400 });
  }

  const { currentEmail, nextEmail } = payload;

  const prisma = getPrisma();
  const identity = await prisma.identity.findUnique({
    where: { id: proof.identityId },
    select: { id: true, email: true, auth0UserId: true },
  });
  if (!identity) {
    return json({ error: "not_found", message: "This account no longer exists." }, { status: 404 });
  }
  if (identity.email !== currentEmail) {
    return json({ error: "stale_request", message: "The account email has changed since this request. Start a new email change." }, { status: 409 });
  }

  const otherPurpose = otherEmailChangePurpose(proof.purpose as "change_email_old" | "change_email_new");
  const bothVerified = await hasConsumedIdentityToken({
    identityId: proof.identityId,
    purpose: otherPurpose,
    payload: proof.payload ?? "",
  });

  if (!bothVerified) {
    return json({
      ok: true,
      verified: proof.purpose === "change_email_old" ? "current" : "new",
      pending: true,
      message: "This mailbox is verified. The email address will change after the other mailbox confirms.",
    }, { status: 202 });
  }

  const taken = await prisma.identity.findFirst({
    where: { email: nextEmail, NOT: { id: proof.identityId } },
    select: { id: true },
  });
  if (taken) {
    return json({ error: "conflict", message: "That address already has an account. Contact support." }, { status: 409 });
  }
  if (!identity.auth0UserId) {
    return json({ error: "auth0_link_missing", message: "Sign in again before changing your email address so we can link your Auth0 account safely." }, { status: 409 });
  }

  try {
    // Auth0 remains the identity source of truth. The local email is changed
    // only after the provider accepts the update.
    await updateAuth0UserEmail(identity.auth0UserId, nextEmail);
  } catch (error) {
    console.error("[account/email] Auth0 email synchronization failed", error);
    return json({
      error: "auth_provider_unavailable",
      message: "Auth0 could not update your email right now. Request a new email change and try again.",
    }, { status: 503 });
  }

  try {
    const memberships = await prisma.tenantMembership.findMany({
      where: { identityId: proof.identityId },
      select: { tenantId: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.identity.update({
        where: { id: proof.identityId },
        data: { email: nextEmail, emailVerifiedAt: new Date() },
      });

      // StaffUser is tenant-RLS protected. Switch tenant context for each
      // membership instead of attempting a cross-tenant update without scope.
      for (const membership of memberships) {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${membership.tenantId}, true)`;
        await tx.staffUser.updateMany({
          where: { identityId: proof.identityId, tenantId: membership.tenantId },
          data: { email: nextEmail },
        });
      }
    });
  } catch (error) {
    // Best-effort compensation keeps Auth0 and Tenvik aligned if the local
    // transaction fails after the provider accepted the new address.
    try {
      await updateAuth0UserEmail(identity.auth0UserId, currentEmail);
    } catch (rollbackError) {
      console.error("[account/email] Auth0 email rollback failed; manual reconciliation required", rollbackError);
    }
    throw error;
  }

  const { platformAudit } = await import("@/lib/audit");
  await platformAudit(
    platformContext(proof.identityId, nextEmail, request),
    "account.email_changed",
    "identity",
    proof.identityId,
    { after: { email: nextEmail } },
  );

  return json({ ok: true, email: nextEmail });
}
