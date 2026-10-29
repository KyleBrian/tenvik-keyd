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

/** Resolve the current staff session, or null. Never throws. */
export async function getSession(): Promise<StaffSession | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const clerk = await clerkSession();

  if (!token && clerk?.userId) {
    const staff = await getPrisma().staffUser.findUnique({
      where: { clerkUserId: clerk.userId },
      include: { tenant: true },
    });
    if (!staff || staff.status !== "active") return null;
    return {
      staffUserId: staff.id,
      tenantId: staff.tenantId,
      email: staff.email,
      fullName: staff.fullName,
      role: staff.role as StaffRole,
      tenantName: staff.tenant.name,
      sessionId: `clerk:${clerk.userId}`,
    };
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
