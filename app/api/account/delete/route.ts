import { z } from "zod";
import { cookies } from "next/headers";
import { json } from "@/lib/http";
import { apiIdentity, SESSION_COOKIE_NAME } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { getPrisma, withIdentity, withTenant } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { normaliseEmail } from "@/lib/identity";
import { consumeIdentityToken, issueIdentityToken } from "@/lib/auth/tokens";
import { blockAuth0User, deleteAuth0User, unblockAuth0User } from "@/lib/auth0-management";

export const dynamic = "force-dynamic";

const Body = z.object({
  confirmEmail: z.string(),
});

/**
 * Delete the account.
 *
 * WHAT IT REMOVES
 *
 * The identity, its memberships, its staff rows, its sessions and its
 * tokens. What it does NOT remove is anybody else's data: the
 * organisations it belonged to keep their subscribers, their invoices
 * and their ledger, because those belong to the organisation and not to
 * the person who was working in it.
 *
 * WHY IT ASKS YOU TO TYPE YOUR EMAIL
 *
 * Somebody who finds an unlocked browser must not be able to destroy the
 * account with one click. The live session proves who is asking; typing
 * the address proves it was a deliberate choice.
 *
 * WHY IT REFUSES WHEN YOU ARE THE LAST ADMINISTRATOR
 *
 * Deleting yourself out of an organisation that has no other
 * administrator leaves an organisation nobody can administer — and
 * that administrator cannot be appointed by somebody who no longer
 * exists. So the account has to hand over first.
 */
export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "invalid_request", message: "Type your email address to confirm." },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.forgotPassword, {});
  if (limited) return limited;

  const cookieStore = await cookies();
  const approvalToken = cookieStore.get("tenvik_delete_confirm")?.value;
  if (!approvalToken) {
    return json(
      { error: "reauth_required", message: "Confirm your identity with Auth0 before deleting your account." },
      { status: 403 },
    );
  }

  const prisma = getPrisma();

  const identity = await withIdentity(session.identityId, (tx) =>
    tx.identity.findUnique({
      where: { id: session.identityId },
      select: { id: true, email: true, auth0UserId: true },
    }),
  );

  if (!identity) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  if (normaliseEmail(parsed.data.confirmEmail) !== identity.email) {
    return json(
      { error: "invalid_request", message: "That is not your email address." },
      { status: 400 },
    );
  }

  // The last administrator of any organisation cannot be deleted.
  const memberships = await withIdentity(identity.id, (tx) =>
    tx.tenantMembership.findMany({
      where: { identityId: identity.id },
      select: { tenantId: true, role: true, status: true },
    }),
  );

  for (const membership of memberships) {
    if (membership.status !== "active" || membership.role !== "admin") continue;

    const administrators = await withTenant(membership.tenantId, (tx) =>
      tx.tenantMembership.count({
        where: { tenantId: membership.tenantId, role: "admin", status: "active" },
      }),
    );

    if (administrators <= 1) {
      return json(
        {
          error: "conflict",
          message:
            "You are the only administrator of an organisation. Give it to somebody else before deleting your account.",
        },
        { status: 409 },
      );
    }
  }

  const tenantIds = memberships.map((membership) => membership.tenantId);

  if (!identity.auth0UserId) {
    return json(
      { error: "auth0_link_missing", message: "This account is not linked to Auth0 and needs support before deletion." },
      { status: 409 },
    );
  }

  // Validate the typed email and all account constraints BEFORE consuming
  // the one-time approval. A typo or last-admin conflict must be retryable.
  const approval = await consumeIdentityToken({
    token: approvalToken,
    purposes: ["delete_account_confirm"],
    identityId: session.identityId,
  });
  if (!approval || approval.identityId !== session.identityId) {
    cookieStore.delete("tenvik_delete_confirm");
    return json(
      { error: "reauth_expired", message: "Your confirmation has expired. Start the deletion process again." },
      { status: 403 },
    );
  }
  cookieStore.delete("tenvik_delete_confirm");

  // Block the Auth0 account first so a failed cleanup can never leave an
  // active credential that silently recreates a deleted Tenvik identity.
  try {
    await blockAuth0User(identity.auth0UserId);
  } catch (error) {
    console.error("[account/delete] Auth0 block failed", error);
    const retry = await issueIdentityToken({
      identityId: identity.id,
      purpose: "delete_account_confirm",
      ttlMinutes: 5,
      requestedIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
    cookieStore.set("tenvik_delete_confirm", retry.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/account/delete",
      maxAge: 300,
    });
    return json({ error: "auth_provider_unavailable", message: "Auth0 could not prepare account deletion. You can retry without signing in again." }, { status: 503 });
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE app_user`;
      await tx.$queryRaw`SELECT set_config('app.identity_id', ${identity.id}, true)`;
      await tx.session.deleteMany({ where: { identityId: identity.id } });
      await tx.identityToken.deleteMany({ where: { identityId: identity.id } });

      // Staff authorisation and its audit actor references are tenant-scoped.
      // Clear legacy staff-linked actor metadata before deleting the staff row:
      // its FK uses SET NULL, which must not bypass the audit immutability rule.
      for (const tenantId of tenantIds) {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        await tx.$executeRaw`
          UPDATE audit_logs
             SET actor_staff_id = NULL,
                 ip = NULL,
                 user_agent = NULL,
                 request_id = NULL
           WHERE tenant_id = ${tenantId}::uuid
             AND actor_identity_id IS NULL
             AND actor_staff_id IN (
               SELECT s.id
                 FROM staff_users s
                WHERE s.tenant_id = ${tenantId}::uuid
                  AND (
                    s.identity_id = ${identity.id}::uuid
                    OR (
                      s.identity_id IS NULL
                      AND lower(s.email) = lower(${identity.email})
                    )
                  )
             )
        `;
        await tx.staffUser.deleteMany({
          where: {
            tenantId,
            OR: [
              { identityId: identity.id },
              { identityId: null, email: identity.email },
            ],
          },
        });
        await tx.tenantMembership.deleteMany({ where: { identityId: identity.id, tenantId } });
      }
      await tx.$queryRaw`SELECT set_config('app.tenant_id', '', true)`;

      // Record deletion without retaining the deleted identity's contact details.
      // writeAudit uses a non-RETURNING insert for null-tenant events.
      await writeAudit(tx, {
        tenantId: null,
        actorIdentityId: identity.id,
        actorStaffId: null,
        actorRole: "identity_owner",
        ip: null,
        userAgent: null,
        requestId: null,
      }, "account.deleted", "identity", null, {
        after: { organisations: tenantIds.length },
      });

      // Anonymise every prior event performed by this identity. The event,
      // action, target, role, timestamp and evidence remain immutable.
      // Clear the identity reference in the same identity-scoped update so
      // identity deletion does not invoke a separate FK update against the
      // audit immutability trigger.
      await tx.$executeRaw`
        UPDATE audit_logs
           SET actor_identity_id = NULL,
               actor_staff_id = NULL,
               ip = NULL,
               user_agent = NULL,
               request_id = NULL
         WHERE actor_identity_id = ${identity.id}::uuid
      `;

      // Remove the deleted person's email from retained sign-in telemetry.
      // The identity context is checked by the login_attempts UPDATE policy;
      // only attempts carrying this identity's own address can be anonymised.
      await tx.$queryRaw`SELECT set_config('app.identity_id', ${identity.id}, true)`;
      await tx.$executeRaw`
        UPDATE login_attempts
           SET email = NULL
         WHERE lower(email) = lower(${identity.email})
      `;

      // Invitations addressed to this identity are no longer actionable after
      // deletion. Replace the contact address with a non-routable tombstone;
      // revoke pending invitations while preserving accepted/revoked history.
      const deletedEmail = "deleted-account@invalid.invalid";
      await tx.$executeRaw`
        UPDATE invitations
           SET email = ${deletedEmail},
               status = CASE WHEN status = 'pending' THEN 'revoked' ELSE status END
         WHERE lower(email) = lower(${identity.email})
      `;

      await tx.identity.delete({ where: { id: identity.id } });
    });
  } catch (error) {
    try {
      await unblockAuth0User(identity.auth0UserId);
    } catch (unblockError) {
      console.error("[account/delete] failed to roll back Auth0 block", unblockError);
    }
    const retry = await issueIdentityToken({
      identityId: identity.id,
      purpose: "delete_account_confirm",
      ttlMinutes: 5,
      requestedIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
    cookieStore.set("tenvik_delete_confirm", retry.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/account/delete",
      maxAge: 300,
    });
    console.error("[account/delete] local deletion failed; approval renewed", error);
    return json({ error: "deletion_failed", message: "The account could not be deleted. You can safely retry." }, { status: 503 });
  }

  cookieStore.delete(SESSION_COOKIE_NAME);

  try {
    await deleteAuth0User(identity.auth0UserId);
  } catch (error) {
    // The Auth0 account remains blocked. Do not unblock it after local
    // deletion; doing so would allow a fresh login to create a new identity.
    console.error("[account/delete] Auth0 deletion pending for blocked user", error);
    cookieStore.delete("tenvik_delete_confirm");
    return json(
      { ok: true, deleted: true, auth0CleanupPending: true },
      { status: 202 },
    );
  }

  cookieStore.delete("tenvik_delete_confirm");
  return json({ ok: true, deleted: true });
}
