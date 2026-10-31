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
 */

import { clerkEnabled } from "@/lib/clerk-config";
import {
  chooseOrganisation,
  findIdentityByEmail,
  identityForClerk,
  linkClerkIdentity,
  recordOrganisationUse,
} from "@/lib/identity";
import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import { auth } from "@clerk/nextjs/server";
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

export interface StaffSession {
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

export async function createSession(params: {
  staffUserId: string;
  tenantId: string;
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
      staffUserId: params.staffUserId,
      tenantId: params.tenantId,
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
 * It is the platform's own, not Clerk's. Clerk knows who the person is;
 * it does not know which ISP they operate, and writing that answer into
 * Clerk's metadata would need a write scope the deployment may not have
 * granted.
 *
 * So the choice lives here, where the platform can check it against the
 * membership before honouring it. A cookie naming an organisation the
 * person is not a member of is ignored, not obeyed.
 */
export const ORGANISATION_COOKIE_NAME = "tenvik_org";

/**
 * Is Clerk switched on for this deployment?
 *
 * Clerk is the account layer for the WEBSITE — the person signing up to
 * look at Tenvik, not the operator using the console. It is optional, and
 * when it is absent the platform falls back to its own sign-in.
 *
 * The decision is the shared one in lib/clerk-config.ts, so the middleware,
 * the root layout, the header and this file cannot disagree. If they did,
 * the header would render Clerk's buttons with no provider above it and the
 * whole site would come down.
 */
function clerkIsConfigured(): boolean {
  return clerkEnabled();
}

/**
 * The Clerk session, or null.
 *
 * WHY THIS IS WRAPPED
 *
 * Clerk's `auth()` THROWS when `clerkMiddleware()` is not installed in the
 * middleware — and it throws whether or not Clerk is configured at all.
 *
 * The operator console has its own scrypt sessions and the customer portal
 * has its own SMS PIN, and neither should depend on Clerk being configured
 * or reachable. The middleware installs `clerkMiddleware()` only when Clerk
 * is switched on, and the root layout mounts `ClerkProvider` on the same
 * switch — so when Clerk is off, nothing here asks it anything.
 *
 * So the call is guarded twice:
 *
 *   * When Clerk is not configured, it is not called at all. There is
 *     nothing to ask it.
 *   * When Clerk IS configured, a failure is caught. A Clerk outage must
 *     not take the operator console down with it — the platform's own
 *     sessions still work, and the operator can carry on.
 *
 * WITHOUT THIS GUARD, EVERY OPERATOR PAGE RETURNS A 500.
 *
 * `getSession()` is called by `requireStaff()`, which every protected page
 * calls. One unguarded `auth()` in the middle of it took down the whole
 * console — the dashboard, the subscribers, the invoices, all of it — for
 * an operator who had just signed up and was told the product was broken.
 */
async function clerkSession(): Promise<{ userId: string | null } | null> {
  if (!clerkIsConfigured()) return null;
  try {
    return await auth();
  } catch {
    // Clerk is unreachable or misconfigured. The platform's own sessions
    // are unaffected, so the operator carries on with those.
    return null;
  }
}

/**
 * The signed-in Clerk user's email and name.
 *
 * Clerk's `auth()` returns the session; the USER carries the email, and
 * the email is what the platform already knows the person by. Reading it
 * is what makes a first-time Clerk sign-in resolve to an existing
 * operator account rather than creating a second one.
 *
 * It returns null rather than throwing when Clerk cannot answer, because
 * a Clerk hiccup must not take the console down — the platform's own
 * scrypt sessions are unaffected.
 */
async function clerkUserDetails(): Promise<{
  email: string;
  fullName: string | null;
} | null> {
  if (!clerkIsConfigured()) return null;
  try {
    const { currentUser } = await import("@clerk/nextjs/server");
    const user = await currentUser();
    if (!user) return null;

    const email = user.emailAddresses?.[0]?.emailAddress ?? null;
    if (!email) return null;

    const name =
      [user.firstName, user.lastName].filter(Boolean).join(" ") ||
      user.username ||
      null;

    return { email, fullName: name };
  } catch {
    return null;
  }
}

/**
 * The staff session for a Clerk user.
 *
 * WHY THIS GOES THROUGH THE IDENTITY AND NOT THE STAFF ROW
 *
 * Because a person can operate more than one organisation, and the
 * Clerk id lives on the identity for exactly that reason. Looking the
 * Clerk id up on the staff row finds ONE row — the first one that
 * happens to carry it — and the person is then permanently locked into
 * whichever organisation that row belongs to, with no way to reach the
 * other one.
 *
 * So the resolution is the same as the email sign-in: the Clerk id
 * resolves to an identity, the identity resolves to its memberships, and
 * the memberships resolve to the organisations. The organisation the
 * session lands in is chosen by the same rule — what they asked for,
 * then the one they used last, then the first by slug.
 *
 * WHY THE CLERK EMAIL IS NOT TRUSTED FOR THE LOOKUP
 *
 * Because Clerk is the authority on who the person is, and the platform
 * is the authority on which organisations they may see. If the two
 * disagree about the email, the person still lands in the organisations
 * the platform says they are a member of.
 *
 * A Clerk user with no membership gets null — not a session in some
 * default organisation. A person who signed up on the website has not
 * been given an operator account, and the platform must not invent one.
 */
async function clerkStaffSession(
  clerkUserId: string,
): Promise<StaffSession | null> {
  const prisma = getPrisma();

  // The organisation the person asked for, if they asked for one. It is
  // a platform cookie rather than anything in Clerk's metadata, because
  // writing to Clerk's metadata needs a write scope the deployment may
  // not have granted, and because the platform's own membership check
  // is the authority either way.
  const requestedSlug = await requestedOrganisationSlug();

  let profile = await identityForClerk(clerkUserId);

  // A Clerk user the platform has never seen. If Clerk holds an email
  // the platform knows, the two are the same person and the link is
  // made. If not, an identity is created with no membership, so the
  // person exists but has no organisation to land in.
  if (!profile) {
    const clerkUser = await clerkUserDetails();
    if (clerkUser?.email) {
      const identityId = await linkClerkIdentity({
        clerkUserId,
        email: clerkUser.email,
        fullName: clerkUser.fullName,
      });

      if (identityId) {
        profile = await findIdentityByEmail(clerkUser.email);
      }
    }
  }

  if (!profile) return null;

  const chosen = chooseOrganisation(profile.organisations, requestedSlug);
  if (!chosen) return null;

  // The staff row the session points at. It carries the role, and the
  // role is per-organisation.
  const staff = await prisma.staffUser.findFirst({
    where: {
      identityId: profile.identityId,
      tenantId: chosen.tenantId,
    },
    include: { tenant: true },
  });

  if (!staff || staff.status !== "active") return null;

  await recordOrganisationUse(profile.identityId, chosen.tenantId);

  return {
    staffUserId: staff.id,
    tenantId: staff.tenantId,
    email: staff.email,
    fullName: staff.fullName,
    role: staff.role as StaffRole,
    tenantName: staff.tenant.name,
    sessionId: `clerk:${clerkUserId}`,
  };
}

/**
 * The organisation the person last chose, from the platform's cookie.
 *
 * It is a cookie rather than a query parameter because it has to
 * survive a redirect through Clerk's own sign-in flow, and it has to
 * apply to every request afterwards.
 */
async function requestedOrganisationSlug(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(ORGANISATION_COOKIE_NAME)?.value ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve the current staff session, or null. Never throws. */
export async function getSession(): Promise<StaffSession | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const clerk = await clerkSession();

  if (!token && clerk?.userId) {
    return clerkStaffSession(clerk.userId);
  }

  if (!token) return null;

  const session = await getPrisma().session.findFirst({
    where: {
      tokenHash: hashToken(token),
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: {
      staffUser: { include: { tenant: true } },
    },
  });

  if (!session) return null;
  if (session.staffUser.status !== "active") return null;

  return {
    staffUserId: session.staffUserId,
    tenantId: session.tenantId,
    email: session.staffUser.email,
    fullName: session.staffUser.fullName,
    role: session.staffUser.role as StaffRole,
    tenantName: session.staffUser.tenant.name,
    sessionId: session.id,
  };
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
 */
export async function requireStaff(
  redirectTo?: string,
): Promise<StaffSession> {
  const session = await getSession();
  if (!session) {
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
  const session = await getSession();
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
