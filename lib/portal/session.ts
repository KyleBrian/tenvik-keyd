/**
 * Subscriber sessions.
 *
 * The portal has its own session, separate from the staff session, and the
 * separation is deliberate in both directions:
 *
 *   - a portal cookie never authenticates a staff route;
 *   - a staff cookie never opens the portal.
 *
 * They are different cookies with different names, different tables and
 * different lookups, so neither can be replayed against the other. Sharing
 * a mechanism would mean a customer could end up in the staff console the
 * moment a check was missed, and a staff session would leak operator-wide
 * data into a page that renders a customer's own data.
 *
 * The design otherwise mirrors the staff session in src/lib/auth.ts: a
 * random token in an httpOnly cookie, only the SHA-256 hash in the
 * database, revocable, and expiring.
 */

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { withTenant } from "@/lib/db";

/** The cookie that carries the portal session. Distinct from the staff one. */
export const PORTAL_SESSION_COOKIE = "isp_portal";

/** How long a portal session lasts. */
export const PORTAL_SESSION_TTL_DAYS = 7;

export interface PortalSession {
  sessionId: string;
  tenantId: string;
  customerId: string;
  accountNumber: string;
  fullName: string;
  phone: string | null;
  expiresAt: Date;
}

/** The hash stored in `portal_sessions.token_hash`. */
export function hashPortalToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** When a session issued now expires. */
export function portalSessionExpiresAt(
  now: Date = new Date(),
  ttlDays: number = PORTAL_SESSION_TTL_DAYS,
): Date {
  return new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
}

export function portalCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export interface PortalSessionRow {
  id: string;
  tenantId: string;
  customerId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface PortalSessionStore {
  create(params: {
    tenantId: string;
    customerId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  /** The live session for a token hash, within one tenant. */
  findByTokenHash(
    tenantId: string,
    tokenHash: string,
  ): Promise<PortalSessionRow | null>;
  /** The customer a session belongs to. */
  findCustomer(
    tenantId: string,
    customerId: string,
  ): Promise<
    | { id: string; accountNumber: string; fullName: string; phone: string | null }
    | null
  >;
  revoke(tenantId: string, sessionId: string): Promise<void>;
}

/** The store the application uses. */
export const prismaPortalSessionStore: PortalSessionStore = {
  async create(params) {
    return withTenant(params.tenantId, async (tx) =>
      tx.portalSession.create({
        data: {
          tenantId: params.tenantId,
          customerId: params.customerId,
          tokenHash: params.tokenHash,
          expiresAt: params.expiresAt,
        },
        select: { id: true },
      }),
    );
  },

  async findByTokenHash(tenantId, tokenHash) {
    return withTenant(tenantId, async (tx) =>
      tx.portalSession.findFirst({
        where: { tenantId, tokenHash },
      }),
    );
  },

  async findCustomer(tenantId, customerId) {
    return withTenant(tenantId, async (tx) =>
      tx.customer.findUnique({
        where: { tenantId_id: { tenantId, id: customerId } },
        select: { id: true, accountNumber: true, fullName: true, phone: true },
      }),
    );
  },

  async revoke(tenantId, sessionId) {
    await withTenant(tenantId, async (tx) =>
      tx.portalSession.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    );
  },
};

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

/**
 * Create a session for a customer.
 *
 * The token is returned once, to be put in the cookie. Only its hash goes
 * into the database.
 *
 * The token carries the tenant id in front of the secret:
 *
 *   <tenantId>.<random>
 *
 * That is what makes the session lookup work under row-level security. The
 * tenant is needed BEFORE the row can be read, because the policy on
 * `portal_sessions` only shows rows belonging to the tenant the connection
 * is currently scoped to. Reading the tenant out of the token means the
 * connection is scoped correctly from the first statement, with no
 * unscoped lookup that would only work for a superuser.
 *
 * A forged tenant in a token does not help an attacker: the row lookup is
 * scoped to that tenant as well, so a token naming somebody else's tenant
 * simply finds nothing.
 */
export async function createPortalSession(params: {
  tenantId: string;
  customerId: string;
  store?: PortalSessionStore;
  now?: Date;
}): Promise<{ token: string; expiresAt: Date }> {
  const store = params.store ?? prismaPortalSessionStore;
  const secret = randomBytes(32).toString("base64url");
  const token = `${params.tenantId}.${secret}`;
  const expiresAt = portalSessionExpiresAt(params.now);

  await store.create({
    tenantId: params.tenantId,
    customerId: params.customerId,
    tokenHash: hashPortalToken(token),
    expiresAt,
  });

  return { token, expiresAt };
}

/**
 * Read the tenant out of a token.
 *
 * Returns null for anything that is not a token this module issued.
 */
export function parsePortalToken(token: string): { tenantId: string } | null {
  const match = /^([0-9a-fA-F-]{36})\.([A-Za-z0-9_-]{16,})$/.exec(token);
  if (!match) return null;
  return { tenantId: match[1]! };
}

/**
 * Resolve the current portal session, or null.
 *
 * Never throws and never redirects, so an API handler can use it directly.
 */
export async function getPortalSession(
  store: PortalSessionStore = prismaPortalSessionStore,
): Promise<PortalSession | null> {
  const jar = await cookies();
  const token = jar.get(PORTAL_SESSION_COOKIE)?.value;
  if (!token) return null;

  const parsed = parsePortalToken(token);
  if (!parsed) return null;

  const row = await store.findByTokenHash(
    parsed.tenantId,
    hashPortalToken(token),
  );
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;

  const customer = await store.findCustomer(row.tenantId, row.customerId);
  if (!customer) return null;

  return {
    sessionId: row.id,
    tenantId: row.tenantId,
    customerId: row.customerId,
    accountNumber: customer.accountNumber,
    fullName: customer.fullName,
    phone: customer.phone,
    expiresAt: row.expiresAt,
  };
}

/**
 * Require a portal session. Redirects to the portal sign-in when there is
 * none.
 */
export async function requirePortalSession(
  store: PortalSessionStore = prismaPortalSessionStore,
): Promise<PortalSession> {
  const session = await getPortalSession(store);
  if (!session) {
    redirect("/portal/login");
  }
  return session;
}

/**
 * The session for an API handler. Returns null instead of redirecting, so
 * the handler can answer 401 rather than returning an HTML login page.
 */
export async function portalApiSession(
  store: PortalSessionStore = prismaPortalSessionStore,
): Promise<PortalSession | null> {
  return getPortalSession(store);
}

/** Revoke a session. */
export async function revokePortalSession(
  sessionId: string,
  tenantId: string,
  store: PortalSessionStore = prismaPortalSessionStore,
): Promise<void> {
  await store.revoke(tenantId, sessionId);
}
