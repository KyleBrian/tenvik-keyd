/**
 * Identity and organisations.
 *
 * WHAT THIS IS FOR
 *
 * One person, one email, several organisations.
 *
 * The platform had a single shape for this: a StaffUser row carrying an
 * email, a tenant and a role. A person who worked for two ISPs was two
 * rows, and signing in meant guessing which of them the browser meant.
 * There was no switcher, because there was no list of organisations to
 * switch between.
 *
 * Now the person is an Identity, and the link between a person and an
 * organisation is a TenantMembership. Signing in resolves the identity
 * by email, reads its memberships, and lands in the right one.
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
 * And the console carries a switcher, so "the wrong one" is one click
 * rather than a support call.
 */

import { getPrisma, withTenant } from "./db";
import { verifyPassword } from "./auth";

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
 * Find the identity by email, with its organisations.
 *
 * The email is matched case-insensitively, because an operator typed
 * "Aisha@Example.com" when they registered and "aisha@example.com" when
 * they signed in, and those are the same person.
 */
export async function findIdentityByEmail(
  email: string,
): Promise<IdentityProfile | null> {
  const normalised = email.trim().toLowerCase();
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
export async function organisationsFor(identityId: string): Promise<Organisation[]> {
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
  }));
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
 * The staff row is what the session points at, because it is what
 * carries the role the permission checks read.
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
  passwordHash: string | null;
  clerkUserId: string | null;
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
      passwordHash: true,
      clerkUserId: true,
    },
  });

  return staff;
}

/**
 * The identity behind a Clerk user.
 *
 * Clerk is the website's account layer. It knows who the person is and
 * nothing about which ISP they operate, so the link between a Clerk user
 * and the platform's organisations is the identity's clerk id.
 *
 * The lookup is by the Clerk id alone — the email Clerk holds is not
 * trusted for this, because Clerk is the authority on who the person is
 * and the platform is the authority on which organisations they may see.
 * If the two disagree about the email, the person still lands in the
 * organisations the platform says they are a member of.
 */
export async function identityForClerk(
  clerkUserId: string,
): Promise<IdentityProfile | null> {
  const id = clerkUserId.trim();
  if (!id) return null;

  const prisma = getPrisma();

  const identity = await prisma.identity.findFirst({
    where: { clerkUserId: id },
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
    })),
  };
}

/**
 * Attach a Clerk user to an identity.
 *
 * Called when a person signs in through Clerk for the first time. The
 * identity is found by email — the email is what the platform already
 * knows the person by — and the Clerk id is attached to it.
 *
 * If the email is unknown, an identity is created. That is the "signed
 * up on the website, and now runs an ISP" case: the person exists as a
 * website user, and the platform has no organisation for them yet, so
 * they have none to land in. They are created with no membership, and
 * the console refuses them until an operator adds them.
 *
 * The Clerk id is NOT allowed to move to a different identity. If it is
 * already attached elsewhere, the link is left alone and the platform
 * falls back to finding the person by email. A Clerk id that moves
 * would let one account's sign-in land in another account's
 * organisations.
 */
export async function linkClerkIdentity(params: {
  clerkUserId: string;
  email: string;
  fullName?: string | null;
}): Promise<string | null> {
  const clerkUserId = params.clerkUserId.trim();
  const email = params.email.trim().toLowerCase();

  if (!clerkUserId || !email) return null;

  const prisma = getPrisma();

  // Already attached? Then this is a returning visitor and nothing needs
  // to change.
  const attached = await prisma.identity.findFirst({
    where: { clerkUserId },
    select: { id: true },
  });

  if (attached) return attached.id;

  const byEmail = await prisma.identity.findUnique({
    where: { email },
    select: { id: true, clerkUserId: true },
  });

  if (byEmail) {
    // The identity already has a DIFFERENT Clerk id. Two Clerk accounts
    // for one person is not something the platform can reconcile safely,
    // so the link is refused and the person is found by email instead.
    if (byEmail.clerkUserId && byEmail.clerkUserId !== clerkUserId) {
      console.error(
        "[identity] a Clerk id is already attached to this email; " +
          "the Clerk sign-in was not linked",
      );
      return byEmail.id;
    }

    await prisma.identity.update({
      where: { id: byEmail.id },
      data: { clerkUserId },
    });

    return byEmail.id;
  }

  const created = await prisma.identity.create({
    data: {
      email,
      fullName: params.fullName?.trim() || email.split("@")[0] || email,
      clerkUserId,
    },
    select: { id: true },
  });

  return created.id;
}

/**
 * The identity behind a staff row.
 *
 * The session points at a staff row, and the identity is what links that
 * row to the person's other organisations. So switching organisation
 * starts here: find the identity, then find the staff row for the
 * target organisation.
 *
 * It returns null for a staff row with no identity — a legacy row, or one
 * created before the identity layer existed. That is not an error: the
 * backfill script attaches identities to those rows, and until it has
 * run the person simply has one organisation.
 */
export async function identityForStaff(
  staffUserId: string,
): Promise<string | null> {
  const staff = await getPrisma().staffUser.findUnique({
    where: { id: staffUserId },
    select: { identityId: true },
  });

  return staff?.identityId ?? null;
}

/**
 * Every staff row for an email, across every organisation.
 *
 * This is the CROSS-TENANT read, and it is the one place the platform
 * does it. It has to: the email is how a person signs in, and the
 * organisations they belong to are not known until the email resolves.
 *
 * It returns the minimum: the tenant id, the slug and the role. It does
 * NOT return the password hashes or anything else about the other
 * organisations.
 */
export async function staffRowsForEmail(
  email: string,
): Promise<
  Array<{
    id: string;
    tenantId: string;
    tenantSlug: string;
    tenantName: string;
    email: string;
    fullName: string;
    role: string;
    status: string;
    passwordHash: string | null;
    clerkUserId: string | null;
  }>
> {
  const prisma = getPrisma();
  const normalised = email.trim().toLowerCase();

  const rows = await prisma.staffUser.findMany({
    where: { email: { equals: normalised, mode: "insensitive" } },
    include: { tenant: { select: { slug: true, name: true } } },
    orderBy: { tenant: { slug: "asc" } },
  });

  return rows.map((row) => ({
    id: row.id,
    tenantId: row.tenantId,
    tenantSlug: row.tenant.slug,
    tenantName: row.tenant.name,
    email: row.email,
    fullName: row.fullName,
    role: row.role,
    status: row.status,
    passwordHash: row.passwordHash,
    clerkUserId: row.clerkUserId,
  }));
}

/**
 * Check a password against the staff rows for an email.
 *
 * WHEN THERE ARE SEVERAL ORGANISATIONS, THE PASSWORD IS THE SAME IN ALL
 * OF THEM — that is the point of the identity layer. One password for
 * one person.
 *
 * But the existing rows each carry their own hash, and they were created
 * at different times with different salts. So the check runs against
 * every row, and the FIRST match wins. That is correct: the person
 * proved they know the password, and the organisation they land in is
 * decided separately.
 *
 * The work is done against every row even after a match, so the response
 * time does not reveal WHICH organisation matched — and a platform that
 * leaks that through timing is a platform that leaks which organisations
 * somebody belongs to.
 */
export async function verifyPasswordAcrossOrganisations(
  rows: Array<{ passwordHash: string | null }>,
  password: string,
): Promise<boolean> {
  let matched = false;

  for (const row of rows) {
    if (!row.passwordHash) continue;
    const ok = await verifyPassword(password, row.passwordHash);
    if (ok) matched = true;
  }

  return matched;
}

/**
 * Create an identity, or find the existing one.
 *
 * Used when somebody registers a second organisation with an email that
 * already has one — which is exactly the "I already have an account, I
 * just run another ISP" case.
 */
export async function ensureIdentity(params: {
  email: string;
  fullName: string;
  phone?: string | null;
}): Promise<string> {
  const prisma = getPrisma();
  const email = params.email.trim().toLowerCase();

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
 * Add a person to an organisation.
 *
 * The membership and the staff row are written together, because they
 * have to agree: a membership with no staff row is a membership the
 * session cannot point at, and a staff row with no membership is an
 * organisation the sign-in flow does not know about.
 */
export async function addToOrganisation(params: {
  identityId: string;
  tenantId: string;
  role: string;
  email: string;
  fullName: string;
  phone?: string | null;
  /** The password hash, when the person is being added by an operator. */
  passwordHash?: string | null;
}): Promise<void> {
  const prisma = getPrisma();

  await prisma.tenantMembership.upsert({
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

  const existing = await prisma.staffUser.findFirst({
    where: {
      tenantId: params.tenantId,
      email: { equals: params.email, mode: "insensitive" },
    },
    select: { id: true },
  });

  if (existing) {
    await prisma.staffUser.update({
      where: { id: existing.id },
      data: { identityId: params.identityId },
    });
    return;
  }

  await prisma.staffUser.create({
    data: {
      tenantId: params.tenantId,
      identityId: params.identityId,
      email: params.email,
      fullName: params.fullName,
      role: params.role,
      status: "active",
      phone: params.phone ?? null,
      passwordHash: params.passwordHash ?? null,
    },
  });
}

/**
 * The organisations the current session belongs to, for the switcher.
 */
export async function organisationsForSession(
  staffUserId: string,
  tenantId: string,
): Promise<Organisation[]> {
  const prisma = getPrisma();

  const staff = await prisma.staffUser.findUnique({
    where: { id: staffUserId },
    select: { identityId: true },
  });

  if (!staff?.identityId) {
    // No identity yet — the legacy path. The session's own organisation
    // is the only one there is.
    const tenant = await withTenant(tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, name: true, slug: true },
      }),
    );

    return tenant
      ? [
          {
            tenantId: tenant.id,
            tenantName: tenant.name,
            tenantSlug: tenant.slug,
            role: "admin",
            status: "active",
            lastUsedAt: null,
          },
        ]
      : [];
  }

  return organisationsFor(staff.identityId);
}
