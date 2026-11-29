/**
 * Invitations.
 *
 * THE TOKEN IS THE SECRET
 *
 * An invitation is a link. Anybody who has the link may use it, so the
 * link is treated as a bearer credential and handled like one:
 *
 *   - 32 random bytes, and only the SHA-256 is stored.
 *   - Single use. Accepting it marks it accepted.
 *   - Expiring.
 *   - Revocable.
 *   - Rate limited on creation and on acceptance.
 *
 * THE EMAIL IS WHERE TO SEND IT, AND NOTHING ELSE
 *
 * The invitation carries an email address, and that address is how the
 * link reaches somebody. It is NOT a condition on who may accept.
 *
 * The person who accepts is whoever is signed in when they accept it.
 * They are not required to be the person who was invited, their address
 * is not compared with the invitation's address, and the invitation's
 * address is never copied onto the membership. A different person
 * accepting is allowed — it is the token that was being forwarded, not
 * a named guest list.
 *
 * This is the point of the whole change. The old model matched people
 * by email, which meant anybody who could type an address could walk
 * into an organisation. Here the token and an authenticated session are
 * what grant access, and the email is a delivery detail.
 *
 * THE MEMBERSHIP IS WRITTEN IN ONE PLACE
 *
 * Accepting calls addToOrganisationWithin(), the same primitive that
 * creates an organisation's first membership. There is no second way to
 * write a membership in this codebase, so an invitation cannot drift
 * into a looser rule than the one the platform uses everywhere else.
 */

import { randomBytes, createHash } from "node:crypto";
import { getPrisma, withTenant } from "@/lib/db";
import { addToOrganisationWithin, normaliseEmail } from "@/lib/identity";
import { writeAudit } from "@/lib/audit";

const DEFAULT_TTL_DAYS = 7;
const MAX_PENDING_PER_TENANT = 100;

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface CreatedInvitation {
  invitationId: string;
  /** The raw token. Only ever passed to the mailer or shown once. */
  token: string;
  expiresAt: Date;
  tenantId: string;
  tenantName: string;
  email: string;
  role: string;
}

export type CreateInvitationResult =
  | { ok: true; invitation: CreatedInvitation }
  | { ok: false; error: string };

/**
 * Create an invitation.
 *
 * It does NOT create a membership. That happens when the invitation is
 * accepted, and it happens through the one primitive that writes a
 * membership.
 */
export async function createInvitation(params: {
  tenantId: string;
  email: string;
  role: string;
  invitedByIdentityId: string;
  /** The inviter's address, for the audit row. */
  invitedByEmail?: string | null;
  ttlDays?: number;
}): Promise<CreateInvitationResult> {
  const prisma = getPrisma();
  const email = normaliseEmail(params.email);

  if (!email || !email.includes("@")) {
    return { ok: false, error: "Enter a valid email address." };
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: params.tenantId },
    select: { id: true, name: true, status: true },
  });

  if (!tenant) {
    return { ok: false, error: "That organisation no longer exists." };
  }

  if (tenant.status === "archived") {
    return { ok: false, error: "That organisation is archived." };
  }

  // A cap on the outstanding invitations. Without it, an organisation
  // could accumulate a hundred thousand pending invitations, each one a
  // live token.
  const pending = await prisma.invitation.count({
    where: { tenantId: params.tenantId, status: "pending" },
  });

  if (pending >= MAX_PENDING_PER_TENANT) {
    return {
      ok: false,
      error:
        "That organisation already has too many outstanding invitations. Revoke some of them first.",
    };
  }

  // An invitation to somebody who is already a member is a mistake, and
  // it is worth saying so: the person is already in, so the invitation
  // will do nothing.
  const existingMember = await prisma.tenantMembership.findFirst({
    where: { tenantId: params.tenantId, identity: { email } },
    select: { id: true },
  });

  if (existingMember) {
    return {
      ok: false,
      error: "That address is already a member of this organisation.",
    };
  }

  const raw = randomBytes(32).toString("base64url");
  const tokenHash = hashInvitationToken(raw);
  const expiresAt = new Date(
    Date.now() + (params.ttlDays ?? DEFAULT_TTL_DAYS) * 24 * 60 * 60 * 1000,
  );

  // The insert happens inside the tenant context.
  //
  // The invitations table is FORCED, and its insert policy says: you
  // may create an invitation in the organisation whose context you have
  // set. The inviter is inside that organisation, so the context is
  // theirs — and without it the insert is refused by the database,
  // which is the right answer: an invitation written outside any
  // organisation would be an invitation nobody could revoke.
  const invitationId = await withTenant(params.tenantId, async (tx) => {
    const created = await tx.invitation.create({
      data: {
        tokenHash,
        tenantId: params.tenantId,
        email,
        role: params.role,
        status: "pending",
        expiresAt,
        invitedByIdentityId: params.invitedByIdentityId,
      },
      select: { id: true },
    });

    // The audit row goes in with the invitation, so "who sent this, and
    // when" cannot be lost if the process dies between the two.
    await writeAudit(
      tx as never,
      {
        tenantId: params.tenantId,
        actorIdentityId: params.invitedByIdentityId,
        actorStaffId: null,
        actorRole: null,
        actorEmail: params.invitedByEmail ?? null,
        ip: null,
        userAgent: null,
        requestId: null,
      },
      "invitation.created",
      "invitation",
      created.id,
      { after: { email, role: params.role } },
    );

    return created.id;
  });

  return {
    ok: true,
    invitation: {
      invitationId,
      token: raw,
      expiresAt,
      tenantId: tenant.id,
      tenantName: tenant.name,
      email,
      role: params.role,
    },
  };
}

export type AcceptInvitationResult =
  | {
      ok: true;
      tenantId: string;
      tenantSlug: string;
      tenantName: string;
      role: string;
    }
  | {
      ok: false;
      error: string;
      /** "invalid" | "expired" | "revoked" | "used" | "conflict" */
      kind: string;
    };

/**
 * Accept an invitation.
 *
 * The membership and the staff row are written by the same primitive
 * that creates an organisation's first membership. Nothing else writes
 * a membership.
 *
 * The accepting person is whoever is signed in. Their own identity
 * supplies the name, the address and the phone; the invitation's
 * address is not used for anything except having been where the link
 * was sent.
 */
export async function acceptInvitation(params: {
  token: string;
  identityId: string;
}): Promise<AcceptInvitationResult> {
  const prisma = getPrisma();
  const tokenHash = hashInvitationToken(params.token);

  try {
    return await prisma.$transaction(async (tx) => {
      // The invitation is looked up by the token being presented, and
      // the row-level security says: you may read the invitation whose
      // token you are presenting, and nothing else. The accepter has no
      // tenant context for this organisation — they are not a member
      // yet, which is the whole point.
      await tx.$queryRaw`SELECT set_config('app.invite_token', ${tokenHash}, true)`;

      const invitation = await tx.invitation.findFirst({
        where: { tokenHash },
        select: {
          id: true,
          tenantId: true,
          role: true,
          status: true,
          expiresAt: true,
          tenant: { select: { slug: true, name: true, status: true } },
        },
      });

      if (!invitation) {
        return {
          ok: false as const,
          kind: "invalid",
          error: "That invitation is not valid.",
        };
      }

      if (invitation.status === "accepted") {
        return {
          ok: false as const,
          kind: "used",
          error: "That invitation has already been used.",
        };
      }

      if (invitation.status === "revoked") {
        return {
          ok: false as const,
          kind: "revoked",
          error: "That invitation was withdrawn.",
        };
      }

      if (invitation.expiresAt.getTime() <= Date.now()) {
        await tx.invitation.update({
          where: { id: invitation.id },
          data: { status: "expired" },
        });

        return {
          ok: false as const,
          kind: "expired",
          error: "That invitation has expired.",
        };
      }

      if (invitation.tenant.status === "archived") {
        return {
          ok: false as const,
          kind: "invalid",
          error: "That organisation is archived.",
        };
      }

      // From here on it is work inside the organisation, so the tenant
      // context is set.
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${invitation.tenantId}, true)`;

      // The accepting person. Their own identity, never the
      // invitation's email address.
      const identity = await tx.identity.findUnique({
        where: { id: params.identityId },
        select: { id: true, email: true, fullName: true, phone: true },
      });

      if (!identity) {
        return {
          ok: false as const,
          kind: "invalid",
          error: "That account could not be found.",
        };
      }

      await addToOrganisationWithin(tx as never, {
        identityId: identity.id,
        tenantId: invitation.tenantId,
        role: invitation.role,
        email: identity.email,
        fullName: identity.fullName,
        phone: identity.phone,
      });

      // The membership was granted. That is the event that matters, and
      // it is recorded with the person who took the invitation up —
      // not with the address the invitation was sent to.
      await writeAudit(
        tx as never,
        {
          tenantId: invitation.tenantId,
          actorIdentityId: identity.id,
          actorStaffId: null,
          actorRole: invitation.role,
          actorEmail: identity.email,
          ip: null,
          userAgent: null,
          requestId: null,
        },
        "member.added",
        "tenant_membership",
        identity.id,
        { after: { role: invitation.role, via: "invitation" } },
      );

      await writeAudit(
        tx as never,
        {
          tenantId: invitation.tenantId,
          actorIdentityId: identity.id,
          actorStaffId: null,
          actorRole: invitation.role,
          actorEmail: identity.email,
          ip: null,
          userAgent: null,
          requestId: null,
        },
        "invitation.accepted",
        "invitation",
        invitation.id,
        { after: { acceptedBy: identity.id } },
      );

      // The invitation is consumed. A second acceptance of the same
      // token finds it used, and the membership check below is the
      // second line of defence.
      const consumed = await tx.invitation.updateMany({
        where: { id: invitation.id, status: "pending" },
        data: {
          status: "accepted",
          acceptedByIdentityId: identity.id,
          acceptedAt: new Date(),
        },
      });

      if (consumed.count === 0) {
        return {
          ok: false as const,
          kind: "used",
          error: "That invitation has already been used.",
        };
      }

      return {
        ok: true as const,
        tenantId: invitation.tenantId,
        tenantSlug: invitation.tenant.slug,
        tenantName: invitation.tenant.name,
        role: invitation.role,
      };
    });
  } catch (error) {
    console.error("[invitations] could not accept the invitation", error);
    return {
      ok: false,
      kind: "invalid",
      error: "That invitation could not be accepted.",
    };
  }
}

/**
 * The outstanding invitations for an organisation.
 *
 * Read inside the tenant, like every other tenant-scoped read.
 */
export async function pendingInvitations(
  tenantId: string,
): Promise<
  Array<{
    id: string;
    email: string;
    role: string;
    status: string;
    expiresAt: Date;
    createdAt: Date;
  }>
> {
  return withTenant(tenantId, (tx) =>
    tx.invitation.findMany({
      where: { tenantId },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
  );
}

/**
 * Revoke an outstanding invitation.
 *
 * The token stops working the moment it is revoked. That is the whole
 * point of keeping it revocable: a link that was sent to the wrong
 * address is a live credential until somebody takes it back.
 */
export async function revokeInvitation(params: {
  tenantId: string;
  invitationId: string;
  revokedByIdentityId: string;
  revokedByEmail?: string | null;
}): Promise<boolean> {
  const result = await withTenant(params.tenantId, async (tx) => {
    const revoked = await tx.invitation.updateMany({
      where: { id: params.invitationId, tenantId: params.tenantId, status: "pending" },
      data: { status: "revoked" },
    });

    if (revoked.count > 0) {
      await writeAudit(
        tx as never,
        {
          tenantId: params.tenantId,
          actorIdentityId: params.revokedByIdentityId,
          actorStaffId: null,
          actorRole: null,
          actorEmail: params.revokedByEmail ?? null,
          ip: null,
          userAgent: null,
          requestId: null,
        },
        "invitation.revoked",
        "invitation",
        params.invitationId,
      );
    }

    return revoked.count;
  });

  return result > 0;
}
