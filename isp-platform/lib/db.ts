/**
 * Database access.
 *
 * Two rules, and everything else follows from them:
 *
 *   1. The Prisma client is a singleton. Next.js dev mode reloads modules on
 *      every edit, and a new client per reload exhausts the Postgres
 *      connection pool.
 *
 *   2. Business data is only ever read or written inside withTenant(), which
 *      sets the transaction-local `app.tenant_id`. The row-level security
 *      policies bind every tenant-scoped table to that setting, so a query
 *      that forgets its WHERE clause returns nothing rather than another
 *      operator's customers.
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
    // Transaction-local: `true` means the setting is discarded when the
    // transaction ends, so it cannot leak to another tenant on a pooled
    // connection.
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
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
