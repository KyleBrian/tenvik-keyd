/**
 * Authentication and session management.
 *
 * Design choices worth knowing:
 *
 *  - Password hashing uses Node's built-in scrypt. No native dependency, no
 *    bcrypt build step, and scrypt is memory-hard, which matters for a system
 *    holding a customer's staff credentials.
 *  - Sessions are database rows, not signed JWTs. A staff session must be
 *    revocable immediately when an employee leaves; a stateless token cannot
 *    be revoked before it expires.
 *  - The raw session token lives only in the cookie. The database stores a
 *    SHA-256 hash, so a database leak does not hand over live sessions.
 *
 * THE ONE CREDENTIAL
 *
 * The password hash lives on the Identity — the person — and not on the
 * staff row. There is exactly one hash per person, it is checked once,
 * and it is the same in every organisation they belong to.
 *
 * The previous model kept a hash per staff row and accepted a sign-in
 * that matched ANY of them. That made "the password from organisation A
 * opens organisation B" true by construction.
 *
 * A SESSION MAY HAVE NO ORGANISATION
 *
 * A person who has signed up but has not joined an organisation yet is a
 * real state, and it is the state every new signup is in. Their session
 * carries no tenant, and it can list the organisations they belong to,
 * create one, and accept an invitation into one. It cannot read
 * tenant-scoped data, and the console refuses it exactly as it refuses a
 * missing session.
 *
 * REVOCATION IS CHECKED ON EVERY REQUEST
 *
 * Deleting a staff row and hoping the session dies is not revocation.
 * So every session resolution re-reads the staff row and the membership
 * and refuses the session if either has gone. A revoked member's
 * existing session stops working at the next request, not at the next
 * expiry.
 */

import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getPrisma } from "./db";
import type { StaffRole } from "./routes";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

const KEYLEN = 64;
const SESSION_COOKIE = "isp_session";
const SESSION_TTL_DAYS = 14;

/**
 * A signed-in person.
 *
 * The organisation is optional. It is null for a session that has not
 * entered an organisation yet, and for one whose organisation has been
 * archived out from under them.
 */
export interface IdentitySession {
  identityId: string;
  email: string;
  fullName: string;
  /** Null when the session is not pinned to an organisation. */
  tenantId: string | null;
  /** Null when the session is not pinned to an organisation. */
  staffUserId: string | null;
  /** Null when the session is not pinned to an organisation. */
  role: StaffRole | null;
  tenantName: string | null;
  sessionId: string;
}

/**
 * A signed-in person WHO IS IN AN ORGANISATION.
 *
 * The console's session. It always has a tenant, a staff row and a
 * role, because every console page and every console API needs all
 * three.
 */
export interface StaffSession {
  identityId: string;
  staffUserId: string;
  tenantId: string;
  email: string;
  fullName: string;
  role: StaffRole;
  tenantName: string;
  sessionId: string;
}

/** Hash a password with a random salt. Output format: scrypt$salt$hash. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt, KEYLEN);
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

/** Constant-time password verification. Returns false on any malformed input. */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;

  const [, salt, expectedHex] = parts;
  const derived = await scryptAsync(password, salt, KEYLEN);
  const expected = Buffer.from(expectedHex, "hex");

  if (expected.length !== derived.length) return false;
  return timingSafeEqual(derived, expected);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Create a session.
 *
 * The organisation is optional. A session with no tenant is a valid
 * session: it identifies the person and nothing else, and it is what a
 * person who has signed up but has not joined an organisation has.
 *
 * When there IS an organisation, the staff row comes with it — the
 * session resolves to the authorisation record inside that organisation,
 * so the permission checks read the right role.
 */
export async function createSession(params: {
  identityId: string;
  staffUserId?: string | null;
  tenantId?: string | null;
  userAgent?: string | null;
  ipAddress?: string | null;
}): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
  );

  await getPrisma().session.create({
    data: {
      tokenHash: hashToken(token),
      identityId: params.identityId,
      staffUserId: params.staffUserId ?? null,
      tenantId: params.tenantId ?? null,
      userAgent: params.userAgent ?? null,
      ipAddress: params.ipAddress ?? null,
      expiresAt,
    },
  });

  return { token, expiresAt };
}

/**
 * The cookie options for the organisation cookie.
 *
 * A year, because the choice is a preference rather than a credential —
 * and because a person who switches organisation on their phone should
 * not have to do it again on their laptop.
 *
 * It is NOT httpOnly: the switcher reads it on the client to show which
 * organisation is current before the server has answered. That is a
 * tenant SLUG, which is not a secret — it is in the sign-in form — and
 * the server checks it against the membership before honouring it.
 */
export function organisationCookieOptions() {
  return {
    httpOnly: false,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  };
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

export const SESSION_COOKIE_NAME = SESSION_COOKIE;

/**
 * The cookie that remembers which organisation the person is working in.
 *
 * It is the platform's own. It names an organisation SLUG, which is not
 * a secret, and the server checks it against the membership before
 * honouring it: a cookie naming an organisation the person is not a
 * member of is ignored, not obeyed.
 */
export const ORGANISATION_COOKIE_NAME = "tenvik_org";

/**
 * The organisation the person last chose, from the platform's cookie.
 *
 * It is a cookie rather than a query parameter because it has to apply
 * to every request afterwards, and because it survives a redirect
 * through the sign-in flow.
 */
export async function requestedOrganisationSlug(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(ORGANISATION_COOKIE_NAME)?.value ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve the current session, or null. Never throws.
 *
 * THE RE-VALIDATION
 *
 * A session row says who was signed in and which organisation they were
 * in when they signed in. It does not say they still are. So the staff
 * row is re-read and the membership is re-read, and the session is
 * refused if either has gone.
 *
 * That is what makes revocation immediate. Deleting a staff row — which
 * is what removing somebody from an organisation does — takes effect at
 * the next request rather than at the next session expiry.
 */
export async function getSession(): Promise<IdentitySession | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const prisma = getPrisma();

  const session = await prisma.session.findFirst({
    where: {
      tokenHash: hashToken(token),
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: {
      identity: { select: { id: true, email: true, fullName: true } },
      staffUser: {
        select: {
          id: true,
          tenantId: true,
          email: true,
          fullName: true,
          role: true,
          status: true,
        },
      },
      tenant: { select: { id: true, name: true, status: true } },
    },
  });

  if (!session) return null;

  // An organisation that has been archived is not one the console
  // should open. The session stays alive — the person is still signed
  // in, and may still have other organisations — but it is not a
  // console session any more.
  if (session.tenantId && session.tenant?.status === "archived") {
    return {
      identityId: session.identityId,
      email: session.identity.email,
      fullName: session.identity.fullName,
      tenantId: null,
      staffUserId: null,
      role: null,
      tenantName: null,
      sessionId: session.id,
    };
  }

  // The organisation side of the session is re-validated. A session
  // with no organisation is fine — that is a person who has not joined
  // one yet.
  if (session.tenantId) {
    if (!session.staffUser || session.staffUser.status !== "active") {
      return null;
    }

    const membership = await prisma.tenantMembership.findUnique({
      where: {
        identityId_tenantId: {
          identityId: session.identityId,
          tenantId: session.tenantId,
        },
      },
      select: { status: true },
    });

    if (!membership || membership.status !== "active") return null;
  }

  return {
    identityId: session.identityId,
    email: session.identity.email,
    fullName: session.identity.fullName,
    tenantId: session.tenantId,
    staffUserId: session.staffUserId,
    role: session.staffUser ? (session.staffUser.role as StaffRole) : null,
    tenantName: session.tenant?.name ?? null,
    sessionId: session.id,
  };
}

/**
 * The console session, or null.
 *
 * Unlike getSession(), this refuses a session that is not pinned to an
 * organisation. The console is organisation-scoped, so a session with
 * no organisation is no use there — and refusing it here is what keeps
 * the console's strictness intact now that organisation-less sessions
 * exist.
 */
export async function getStaffSession(): Promise<StaffSession | null> {
  const session = await getSession();
  if (!session) return null;
  if (!session.tenantId || !session.staffUserId || !session.role) {
    return null;
  }

  return {
    identityId: session.identityId,
    staffUserId: session.staffUserId,
    tenantId: session.tenantId,
    email: session.email,
    fullName: session.fullName,
    role: session.role,
    tenantName: session.tenantName ?? "",
    sessionId: session.sessionId,
  };
}

/**
 * Require an authenticated person. Redirects to the login page when
 * there is none.
 *
 * Use it on the platform pages — the ones that are about the person
 * rather than about an organisation: the organisation home, the account
 * settings, the invitation acceptance.
 */
export async function requireIdentity(
  redirectTo?: string,
): Promise<IdentitySession> {
  const session = await getSession();
  if (!session) {
    const target = redirectTo
      ? `/login?next=${encodeURIComponent(redirectTo)}`
      : "/login";
    redirect(target);
  }

  return session;
}

/**
 * Require an authenticated staff session. Redirects to the login page when
 * there is none. Use in every protected page and API handler.
 *
 * When the caller passes the path it is protecting, the role matrix in the
 * route registry is enforced here. Hiding a page from the sidebar is not
 * access control: without this, a technician who types /dashboard/payments
 * into the address bar would get the billing screen. The registry already
 * declares which roles may see which page, so the check belongs at the same
 * door that checks the session.
 *
 * A person who is signed in but has not entered an organisation is sent to
 * the organisation home instead. That is not a hole: the console is
 * organisation-scoped, and there is nothing in it they may read yet.
 */
export async function requireStaff(
  redirectTo?: string,
): Promise<StaffSession> {
  const session = await getStaffSession();
  if (!session) {
    const identity = await getSession();
    if (identity && !identity.tenantId) {
      redirect("/organisations");
    }
    const target = redirectTo
      ? `/login?next=${encodeURIComponent(redirectTo)}`
      : "/login";
    redirect(target);
  }

  if (redirectTo) {
    const { matchRoute } = await import("./routes");
    const route = matchRoute(redirectTo);
    if (route?.roles && !route.roles.includes(session.role)) {
      redirect("/dashboard?denied=1");
    }
  }

  return session;
}

/** Require a specific capability. Redirects to the dashboard when denied. */
export async function requirePermission(
  session: StaffSession,
  permission: string,
): Promise<StaffSession> {
  const { can } = await import("./routes");
  const role = session.role;
  if (!can(role, permission as never)) {
    redirect("/dashboard?denied=1");
  }
  return session;
}

export async function revokeSession(sessionId: string): Promise<void> {
  await getPrisma().session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Revoke every session belonging to a person.
 *
 * Used when the credential changes — a password reset or a password
 * claim — because a reset means somebody else may have had the old
 * password. It is also used when somebody leaves an organisation
 * voluntarily: their sessions in THAT organisation die, and their
 * sessions in their other organisations do not, because a person who
 * leaves one ISP has not been signed out of the platform.
 */
export async function revokeIdentitySessions(params: {
  identityId: string;
  tenantId?: string | null;
}): Promise<number> {
  const result = await getPrisma().session.updateMany({
    where: {
      identityId: params.identityId,
      revokedAt: null,
      ...(params.tenantId ? { tenantId: params.tenantId } : {}),
    },
    data: { revokedAt: new Date() },
  });

  return result.count;
}

export async function requestContext(): Promise<{
  userAgent: string | null;
  ipAddress: string | null;
}> {
  const h = await headers();
  return {
    userAgent: h.get("user-agent"),
    ipAddress:
      h.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      h.get("x-real-ip") ??
      null,
  };
}

/**
 * Reject a request that did not come from a valid staff session.
 * API handlers use this instead of requireStaff(), which redirects.
 */
export async function apiStaff(): Promise<StaffSession | null> {
  return getStaffSession();
}

/**
 * Reject a request that did not come from a valid session at all.
 *
 * The platform-level counterpart of apiStaff(): it accepts a session
 * with no organisation, because the organisation home, the account
 * settings and the invitation acceptance all have to work for a person
 * who is not in an organisation yet.
 */
export async function apiIdentity(): Promise<IdentitySession | null> {
  return getSession();
}

/**
 * Reject a request whose staff member may not do this.
 *
 * Hiding a page from the sidebar is not access control. The registry
 * decides which roles may see which page, and this is the same decision
 * applied to the endpoint behind it.
 *
 * It matters most where the endpoint writes to something real: a router
 * credential, a payment credential, a plan. A viewer who can reach
 * /api/network/devices can register a router and set its credentials, and
 * a viewer who can reach /api/network/apply can write to a customer's
 * MikroTik. Both are one curl away from the page they cannot see.
 *
 * The two failures are told apart, because the caller can do something
 * different about each: 401 means sign in, 403 means do not bother.
 */
export async function apiPermission(
  permission: PermissionName,
): Promise<
  | { ok: true; session: StaffSession }
  | { ok: false; status: 401 | 403; error: string }
> {
  const session = await getStaffSession();
  if (!session) {
    return {
      ok: false,
      status: 401,
      error: "unauthorised",
    };
  }

  const { can } = await import("./routes");
  if (!can(session.role, permission)) {
    return {
      ok: false,
      status: 403,
      error: "forbidden",
    };
  }

  return { ok: true, session };
}

/** The permission names the registry declares. */
export type PermissionName = keyof (typeof import("./routes").PERMISSIONS)["admin"];
