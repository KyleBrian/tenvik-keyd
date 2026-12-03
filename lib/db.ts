/**
 * Database access.
 *
 * Two rules, and everything else follows from them:
 *
 *   1. The Prisma client is a singleton. Next.js dev mode reloads modules on
 *      every edit, and a new client per reload exhausts the Postgres
 *      connection pool.
 *
 *   2. Scoped work runs as `app_user` and inside a transaction-local context.
 *      withTenant() sets `app.tenant_id`; withIdentity(), withToken() and
 *      withInvite() set their corresponding identity/token contexts. SET LOCAL
 *      ROLE ensures a privileged deployment connection cannot silently bypass
 *      the RLS policies that protect tenant and platform data.
 *
 * `set_config(..., true)` is transaction-local on purpose. A session-level
 * setting would survive on a pooled connection and leak one tenant's context
 * into the next request that picked the connection up.
 */

import { PrismaClient, Prisma } from "@prisma/client";
import { classifyDatabaseFailure, type DatabaseFailure } from "./db/diagnostics";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = new PrismaClient({
      log:
        process.env.NODE_ENV === "development"
          ? ["warn", "error"]
          : ["error"],
    });
  }
  return globalForPrisma.prisma;
}

export type TenantClient = Prisma.TransactionClient;

/**
 * Run a unit of work as a tenant.
 *
 * The callback receives a transaction client, so every statement inside it
 * runs on one connection with the tenant context already set.
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (tx: TenantClient) => Promise<T>,
): Promise<T> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    // Transaction-local: `true` means the setting is discarded when the
    // transaction ends, so it cannot leak to another tenant on a pooled
    // connection.
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}

/**
 * Run a unit of work as a PERSON.
 *
 * The platform-level counterpart of withTenant().
 *
 * Most of the platform is scoped by organisation, because most of the
 * data belongs to an organisation. But the account layer does not: an
 * identity is a person, not an organisation's property, and the things
 * that happen to a person — signing in, changing a password, listing
 * the organisations they belong to, accepting an invitation — have to
 * happen before anybody knows which organisation, if any, they are in.
 *
 * So those operations set app.identity_id, and the row-level security
 * on the platform tables is written against it. The same
 * transaction-local discipline applies: the setting is discarded when
 * the transaction ends, so it cannot leak onto a pooled connection.
 */
export async function withIdentity<T>(
  identityId: string,
  fn: (tx: TenantClient) => Promise<T>,
): Promise<T> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${identityId}, true)`;
    return fn(tx);
  });
}

/**
 * Run a unit of work as an explicitly allow-listed platform administrator.
 *
 * The identity is verified against platform_admins inside the same
 * transaction using the trusted database connection. Only after that check
 * does the transaction switch into platform_audit_reader. app_user is not a
 * member of that role, so forged session settings cannot grant global access.
 */
export async function withPlatformAdmin<T>(
  identityId: string,
  fn: (tx: TenantClient) => Promise<T>,
): Promise<T> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    // The allow-list is checked under the trusted runtime principal before
    // switching to the isolated, read-only platform audit role.
    const admin = await tx.platformAdmin.findUnique({
      where: { identityId },
      select: { identityId: true },
    });
    if (!admin) throw new Error("platform_admin_required");

    // This role has SELECT access only to null-tenant audit and login records.
    // app_user is not a member and cannot SET ROLE into it.
    await tx.$executeRaw`SET LOCAL ROLE platform_audit_reader`;
    return fn(tx);
  });
}

/**
 * Run the bounded sign-in telemetry retention function. The database
 * function owns the narrowly scoped retention role; callers remain app_user.
 */
export async function cleanupExpiredLoginAttempts(): Promise<number> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    const rows = await tx.$queryRaw<Array<{ deleted: number }>>`
      SELECT cleanup_expired_login_attempts() AS deleted
    `;
    return Number(rows[0]?.deleted ?? 0);
  });
}
/**
 * Run a unit of work holding a TOKEN.
 *
 * A token is looked up by its hash, and the hash is the secret — the
 * raw token never reaches the database. The lookup therefore happens
 * before the platform knows whose token it is, which is exactly the
 * circularity the platform-level row-level security has to solve
 * without giving anything away.
 *
 * So the presented hash is put in app.token_hash, and the policy on
 * identity_tokens says: you may read the token whose hash you are
 * presenting, and any token belonging to the identity you are acting
 * as. Nothing else.
 */
export async function withToken<T>(
  tokenHash: string,
  fn: (tx: TenantClient) => Promise<T>,
): Promise<T> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$queryRaw`SELECT set_config('app.token_hash', ${tokenHash}, true)`;
    return fn(tx);
  });
}

/**
 * Run a unit of work holding an INVITATION TOKEN.
 *
 * The accept flow is the one place where somebody reads a row in an
 * organisation they are not a member of. They are not a member yet —
 * that is what the invitation is for — so they have no tenant context
 * for it and never will have one until the invitation is accepted.
 *
 * app.invite_token therefore scopes the read to the single invitation
 * whose token was presented. The database refuses to show the caller
 * anything else about that organisation.
 */
export async function withInvite<T>(
  tokenHash: string,
  fn: (tx: TenantClient) => Promise<T>,
): Promise<T> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$queryRaw`SELECT set_config('app.invite_token', ${tokenHash}, true)`;
    return fn(tx);
  });
}

/**
 * The same, for a caller that already has a transaction.
 *
 * Used by helpers that are called from inside withTenant() and must not
 * open a nested transaction.
 */
export async function setTenantContext(
  tx: TenantClient,
  tenantId: string,
): Promise<void> {
  await tx.$executeRaw`SET LOCAL ROLE app_user`;
  await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
}

/** Health probe used by /api/health and by the boot check. */
export async function ping(): Promise<boolean> {
  try {
    await getPrisma().$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

/**
 * The health probe that also says WHY.
 *
 * `ping()` answers a yes/no question. On a deployed server the interesting
 * question is not "is the database up" but "it is not, and what is wrong with
 * it" — an unset environment variable and a rejected password need completely
 * different fixes, and both arrive at the operator as the same empty 500.
 */
export async function probeDatabase(): Promise<{
  ok: boolean;
  failure: DatabaseFailure | null;
}> {
  try {
    await getPrisma().$queryRaw`SELECT 1`;
    return { ok: true, failure: null };
  } catch (error) {
    return { ok: false, failure: classifyDatabaseFailure(error) };
  }
}

export { Prisma };
