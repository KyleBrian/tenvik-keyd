/**
 * Identity and organisations.
 *
 * THE MODEL
 *
 *   Identity ──┬── Membership ──> Tenant (organisation)
 *               │                     │
 *               │                     └── StaffUser (role + status)
 *               │
 *               └── the credential (one password, stored once)
 *
 * WHAT THIS IS FOR
 *
 * One person, one email, one password, several organisations.
 *
 * The platform had a single shape for this: a StaffUser row carrying an
 * email, a password hash, a tenant and a role. A person who worked for
 * two ISPs was two rows with two hashes, and signing in meant guessing
 * which of them the browser meant — or, worse, accepting on ANY match,
 * so the password from one organisation opened the other.
 *
 * Now the person is an Identity, the credential lives on the Identity,
 * and the link between a person and an organisation is a
 * TenantMembership.
 *
 * WHY THE STAFF ROW SURVIVES
 *
 * Because it carries the ROLE and the STATUS, and those are genuinely
 * per-organisation. An administrator of one ISP is not automatically an
 * administrator of another, and suspending somebody in one organisation
 * must not suspend them in the others.
 *
 * So the StaffUser is the authorisation record and the Identity is the
 * person. The membership is the explicit list that ties them together.
 *
 * WHAT EMAIL IS, AND WHAT IT IS NOT
 *
 * The email identifies the person. It is how they sign in, and it is
 * the address a password reset and an invitation are sent to.
 *
 * It is NOT an authorisation key. Nothing in this file resolves a
 * person by email in order to GIVE them something. Access is granted by
 * exactly two things and no others:
 *
 *   1. Creating an organisation.
 *   2. Accepting an invitation.
 *
 * Both of them go through addToOrganisation(), which is the only
 * function in the codebase that writes a membership.
 *
 * WHICH ORGANISATION A SIGN-IN LANDS IN
 *
 * When a person has one organisation, there is no question. When they
 * have several, the choice is made in this order:
 *
 *   1. The organisation they explicitly asked for, with a tenant slug.
 *   2. The one they used most recently.
 *   3. The first one, alphabetically by slug, so the behaviour is
 *      deterministic rather than arbitrary.
 *
 * And a person with NO organisation gets a session with no organisation
 * in it, and lands on the platform home — where they can create one or
 * accept an invitation into one.
 */

import { getPrisma, withTenant, type TenantClient } from "./db";

/**
 * An organisation the person belongs to.
 */
export interface Organisation {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  /** The person's role in THIS organisation. */
  role: string;
  status: string;
  /** When they last used this organisation. */
  lastUsedAt: Date | null;
  /** The tenant's own status: active, or archived. */
  tenantStatus?: string;
}

/**
 * The person's identity, with their organisations.
 */
export interface IdentityProfile {
  identityId: string;
  email: string;
  fullName: string;
  phone: string | null;
  organisations: Organisation[];
}

/**
 * Normalise an email address.
 *
 * ONE place, so that "Aisha@Example.com" and "aisha@example.com" can
 * never become two identities, and so that the unique constraint on
 * identities.email means what it looks like it means.
 *
 * It is applied on the way IN — when an address is written — and on the
 * way OUT — when one is looked up. The stored value is always the
 * normalised one.
 */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Compare the Auth0 session claim with the platform's confirmed address. */
export function auth0EmailMatchesIdentity(identityEmail: string, auth0Email: string): boolean {
  return normaliseEmail(identityEmail) === normaliseEmail(auth0Email);
}

/**
 * Find the identity by email, with its organisations.
 *
 * The email is matched case-insensitively, because an operator typed
 * "Aisha@Example.com" when they registered and "aisha@example.com" when
 * they signed in, and those are the same person.
 */
export async function findIdentityByEmail(
  email: string,
): Promise<IdentityProfile | null> {
  const normalised = normaliseEmail(email);
  if (normalised.length === 0) return null;

  const prisma = getPrisma();

  const identity = await prisma.identity.findUnique({
    where: { email: normalised },
    include: {
      memberships: {
        include: { tenant: true },
        orderBy: [{ lastUsedAt: "desc" }, { tenant: { slug: "asc" } }],
      },
    },
  });

  if (!identity) return null;

  return {
    identityId: identity.id,
    email: identity.email,
    fullName: identity.fullName,
    phone: identity.phone,
    organisations: identity.memberships.map((membership) => ({
      tenantId: membership.tenantId,
      tenantName: membership.tenant.name,
      tenantSlug: membership.tenant.slug,
      role: membership.role,
      status: membership.status,
      lastUsedAt: membership.lastUsedAt,
      tenantStatus: membership.tenant.status,
    })),
  };
}

/**
 * The organisations a person may sign in to.
 *
 * A disabled membership is excluded: a person removed from an
 * organisation must not be able to sign into it, whatever their
 * password says.
 */
export async function organisationsFor(
  identityId: string,
): Promise<Organisation[]> {
  const prisma = getPrisma();

  const memberships = await prisma.tenantMembership.findMany({
    where: { identityId, status: "active" },
    include: { tenant: true },
    orderBy: [{ lastUsedAt: "desc" }, { tenant: { slug: "asc" } }],
  });

  return memberships.map((membership) => ({
    tenantId: membership.tenantId,
    tenantName: membership.tenant.name,
    tenantSlug: membership.tenant.slug,
    role: membership.role,
    status: membership.status,
    lastUsedAt: membership.lastUsedAt,
    tenantStatus: membership.tenant.status,
  }));
}

/**
 * The membership linking a person to an organisation.
 *
 * The membership — not the staff row — is the access grant. The staff
 * row is the authorisation record inside the organisation, and it is
 * resolved from the membership.
 */
export async function membershipFor(
  identityId: string,
  tenantId: string,
): Promise<{ id: string; role: string; status: string } | null> {
  const membership = await getPrisma().tenantMembership.findUnique({
    where: { identityId_tenantId: { identityId, tenantId } },
    select: { id: true, role: true, status: true },
  });

  return membership;
}

/**
 * Which organisation a sign-in should land in.
 *
 * The order is: what they asked for, then the one they used last, then
 * the first by slug. The last one is deterministic on purpose — a
 * platform that lands somebody in a random organisation is a platform
 * where "I was in the wrong account" is a mystery.
 */
export function chooseOrganisation(
  organisations: Organisation[],
  requestedSlug?: string | null,
): Organisation | null {
  const active = organisations.filter(
    (organisation) => organisation.status === "active",
  );

  if (active.length === 0) return null;

  if (requestedSlug) {
    const requested = active.find(
      (organisation) => organisation.tenantSlug === requestedSlug,
    );
    if (requested) return requested;
  }

  const mostRecent = active.find(
    (organisation) => organisation.lastUsedAt !== null,
  );
  if (mostRecent) return mostRecent;

  return [...active].sort((a, b) =>
    a.tenantSlug.localeCompare(b.tenantSlug),
  )[0]!;
}

/**
 * Record that a person used an organisation.
 *
 * It is what makes "the one they used last" a real answer rather than a
 * guess, and it is written on every sign-in so the ordering is never
 * stale.
 */
export async function recordOrganisationUse(
  identityId: string,
  tenantId: string,
): Promise<void> {
  try {
    await getPrisma().tenantMembership.updateMany({
      where: { identityId, tenantId },
      data: { lastUsedAt: new Date() },
    });
  } catch {
    // Recording the use is a convenience. A failure must not stop the
    // sign-in — the person is already authenticated at this point.
    console.error(
      `[identity] could not record the organisation use for ${tenantId}`,
    );
  }
}

/**
 * Find the staff row for a person in a specific organisation.
 *
 * The staff row carries the role the permission checks read. It is
 * resolved from the membership, not the other way round: the
 * membership is the access grant, and the staff row says what that
 * access amounts to.
 */
export async function staffFor(
  identityId: string,
  tenantId: string,
): Promise<{
  id: string;
  tenantId: string;
  email: string;
  fullName: string;
  role: string;
  status: string;
} | null> {
  const prisma = getPrisma();

  const staff = await prisma.staffUser.findFirst({
    where: { identityId, tenantId },
    select: {
      id: true,
      tenantId: true,
      email: true,
      fullName: true,
      role: true,
      status: true,
    },
  });

  return staff;
}

/**
 * Create an identity, or return the existing identity's id.
 *
 * Used by the sign-in bridge and by flows that attach an identity to an
 * organisation. Auth0 owns the credential, so nothing here sets a password.
 *
 * The lookup is by the NORMALISED email, and the write is the
 * normalised email, so the unique constraint on identities.email
 * cannot be dodged by changing the capitalisation.
 */
export async function ensureIdentity(params: {
  email: string;
  fullName: string;
  phone?: string | null;
}): Promise<string> {
  const prisma = getPrisma();
  const email = normaliseEmail(params.email);

  const existing = await prisma.identity.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existing) return existing.id;

  const created = await prisma.identity.create({
    data: {
      email,
      fullName: params.fullName,
      phone: params.phone ?? null,
    },
    select: { id: true },
  });

  return created.id;
}

/**
 * A verified Auth0 subject may be linked to one and only one Tenvik identity.
 * A pre-existing email match is linkable only when it has no other Auth0
 * subject. We never merge two existing identities automatically.
 */
export class Auth0IdentityConflict extends Error {
  constructor(message = "This Auth0 account is already linked to a different Tenvik identity.") {
    super(message);
    this.name = "Auth0IdentityConflict";
  }
}

export async function ensureAuth0Identity(params: {
  auth0UserId: string;
  email: string;
  fullName: string;
}): Promise<string> {
  const auth0UserId = params.auth0UserId.trim();
  const email = normaliseEmail(params.email);
  if (!auth0UserId || !email || !email.includes("@")) {
    throw new Error("A valid Auth0 subject and verified email are required.");
  }

  const prisma = getPrisma();

  try {
    return await prisma.$transaction(async (tx) => {
      const bySubject = await tx.identity.findUnique({
        where: { auth0UserId },
        select: { id: true, email: true },
      });

      const byEmail = await tx.identity.findUnique({
        where: { email },
        select: { id: true, auth0UserId: true },
      });

      if (bySubject) {
        // Auth0 subject is the immutable identity key. A session can be old:
        // never let its email claim overwrite the platform's confirmed address.
        if (
          !byEmail ||
          byEmail.id !== bySubject.id ||
          !auth0EmailMatchesIdentity(bySubject.email, email)
        ) {
          throw new Auth0IdentityConflict(
            "Your Auth0 email does not match the email registered on this Tenvik account. Use the account email-change process or contact support.",
          );
        }

        await tx.identity.update({
          where: { id: bySubject.id },
          data: {
            fullName: params.fullName,
            emailVerifiedAt: new Date(),
          },
        });
        return bySubject.id;
      }

      if (byEmail) {
        if (byEmail.auth0UserId && byEmail.auth0UserId !== auth0UserId) {
          throw new Auth0IdentityConflict();
        }

        // Compare-and-set prevents two different Auth0 subjects racing to
        // claim the same unlinked legacy identity by email.
        const linked = await tx.identity.updateMany({
          where: { id: byEmail.id, auth0UserId: null },
          data: {
            auth0UserId,
            fullName: params.fullName,
            emailVerifiedAt: new Date(),
          },
        });

        if (linked.count === 0) {
          const current = await tx.identity.findUnique({
            where: { id: byEmail.id },
            select: { auth0UserId: true },
          });
          if (current?.auth0UserId !== auth0UserId) {
            throw new Auth0IdentityConflict();
          }
          await tx.identity.update({
            where: { id: byEmail.id },
            data: { fullName: params.fullName, emailVerifiedAt: new Date() },
          });
        }
        return byEmail.id;
      }

      const created = await tx.identity.create({
        data: {
          auth0UserId,
          email,
          fullName: params.fullName,
          emailVerifiedAt: new Date(),
        },
        select: { id: true },
      });
      return created.id;
    });
  } catch (error) {
    // Two simultaneous first logins can race on the unique subject/email
    // indexes. Resolve only if the winning row is the same Auth0 subject.
    const linked = await prisma.identity.findUnique({
      where: { auth0UserId },
      select: { id: true, email: true },
    });
    if (linked && linked.email === email) return linked.id;
    throw error;
  }
}

/**
 * Raised when a membership cannot be written because the organisation
 * already holds a staff row for that address under a different person.
 *
 * It is a conflict and not a validation error: the data is not wrong,
 * the two records disagree about who somebody is, and somebody has to
 * decide which one is right.
 */
export class MembershipConflict extends Error {}

/**
 * Add a person to an organisation.
 *
 * THE ONLY FUNCTION THAT WRITES A MEMBERSHIP.
 *
 * Its callers are exactly two:
 *
 *   1. Creating an organisation.
 *   2. Accepting an invitation.
 *
 * There is no third. If a new caller appears, the question to ask is
 * not "how do I write a membership" but "which of those two things is
 * this".
 *
 * The membership and the staff row are written together, in one
 * transaction, because they have to agree: a membership with no staff
 * row is a membership the console cannot authorise against, and a staff
 * row with no membership is an organisation the sign-in flow does not
 * know about.
 *
 * Note what is NOT here: no password. The credential belongs to the
 * person, not to the organisation, and it was written when the account
 * was created or claimed. Adding somebody to a second organisation
 * does not give them a second password, and it does not change the
 * first one.
 */
export async function addToOrganisation(params: {
  identityId: string;
  tenantId: string;
  role: string;
  email: string;
  fullName: string;
  phone?: string | null;
}): Promise<void> {
  await withTenant(params.tenantId, (tx) =>
    addToOrganisationWithin(tx, params),
  );
}

/**
 * The body of addToOrganisation(), for a caller that already has a
 * transaction.
 *
 * Org creation needs the tenant, the membership, the staff row and the
 * starter data in ONE transaction, and the tenant does not exist until
 * it has been created — so it cannot use withTenant(), which opens a
 * transaction of its own. This is the seam.
 */
export async function addToOrganisationWithin(
  tx: TenantClient,
  params: {
    identityId: string;
    tenantId: string;
    role: string;
    email: string;
    fullName: string;
    phone?: string | null;
  },
): Promise<void> {
  const email = normaliseEmail(params.email);

  await tx.tenantMembership.upsert({
    where: {
      identityId_tenantId: {
        identityId: params.identityId,
        tenantId: params.tenantId,
      },
    },
    create: {
      identityId: params.identityId,
      tenantId: params.tenantId,
      role: params.role,
      status: "active",
    },
    update: {
      role: params.role,
      status: "active",
    },
  });

  // The staff row is found by the PERSON, not by the address.
  //
  // The address is a contact field and two staff rows in the same
  // organisation cannot carry the same one, but a person can change
  // their address. So the row that belongs to this identity is found
  // by identity id, and the address is only used to spot a row that
  // has not been linked yet.
  const existing = await tx.staffUser.findFirst({
    where: { tenantId: params.tenantId, identityId: params.identityId },
    select: { id: true, email: true, identityId: true },
  });

  if (existing) {
    await tx.staffUser.update({
      where: { id: existing.id },
      data: {
        email,
        fullName: params.fullName,
        phone: params.phone ?? null,
        role: params.role,
        status: "active",
      },
    });
    return;
  }

  // A row for the same address, not yet linked to anybody. This is a
  // legacy row, and linking it is a repair rather than a takeover.
  const unlinked = await tx.staffUser.findFirst({
    where: { tenantId: params.tenantId, email },
    select: { id: true, identityId: true },
  });

  if (unlinked && unlinked.identityId && unlinked.identityId !== params.identityId) {
    throw new MembershipConflict(
      "This organisation already has a staff record for that address under a different person.",
    );
  }

  if (unlinked) {
    await tx.staffUser.update({
      where: { id: unlinked.id },
      data: {
        identityId: params.identityId,
        fullName: params.fullName,
        phone: params.phone ?? null,
        role: params.role,
        status: "active",
      },
    });
    return;
  }

  await tx.staffUser.create({
    data: {
      tenantId: params.tenantId,
      identityId: params.identityId,
      email,
      fullName: params.fullName,
      role: params.role,
      status: "active",
      phone: params.phone ?? null,
    },
  });
}

/**
 * Take a person out of an organisation.
 *
 * Revoking access is deleting the membership and the staff row. It is
 * NOT changing a password: the credential belongs to the person, and it
 * is the same in every organisation they are in. A person removed from
 * one organisation keeps their password and their other organisations.
 *
 * The sessions for that organisation are killed. A session that is
 * still alive after the membership is gone is a session that still
 * works, and the whole point of revoking is that it stops.
 */
export async function removeFromOrganisation(params: {
  identityId: string;
  tenantId: string;
}): Promise<void> {
  const prisma = getPrisma();

  await prisma.$transaction(async (tx) => {
    // The tenant context is set for the same reason it is set when an
    // organisation is created: the work here is work inside that
    // organisation, and the database should be able to say so.
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${params.tenantId}, true)`;

    await tx.tenantMembership.deleteMany({
      where: { identityId: params.identityId, tenantId: params.tenantId },
    });

    await tx.staffUser.deleteMany({
      where: { identityId: params.identityId, tenantId: params.tenantId },
    });

    // Every session that was pinned to that organisation dies with it.
    await tx.session.updateMany({
      where: { identityId: params.identityId, tenantId: params.tenantId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
}

/**
 * How many organisations still have at least one administrator.
 *
 * The last administrator of an organisation cannot be removed, demoted or
 * walked out of. An organisation with no administrator is an
 * organisation nobody can administer.
 */
export async function countAdministrators(tenantId: string): Promise<number> {
  return getPrisma().tenantMembership.count({
    where: { tenantId, role: "admin", status: "active" },
  });
}

/**
 * The people in an organisation.
 *
 * Read inside the tenant, because the member list is tenant-scoped
 * data like everything else. The counts come from the membership, which
 * is the explicit list, and the staff row is joined on for the status.
 */
export async function listMembers(
  tenantId: string,
): Promise<
  Array<{
    membershipId: string;
    identityId: string;
    email: string;
    fullName: string;
    role: string;
    status: string;
    lastUsedAt: Date | null;
    joinedAt: Date;
  }>
> {
  return withTenant(tenantId, async (tx) => {
    const memberships = await tx.tenantMembership.findMany({
      where: { tenantId },
      include: { identity: { select: { id: true, email: true, fullName: true } } },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    });

    return memberships.map((membership) => ({
      membershipId: membership.id,
      identityId: membership.identityId,
      email: membership.identity.email,
      fullName: membership.identity.fullName,
      role: membership.role,
      status: membership.status,
      lastUsedAt: membership.lastUsedAt,
      joinedAt: membership.createdAt,
    }));
  });
}
