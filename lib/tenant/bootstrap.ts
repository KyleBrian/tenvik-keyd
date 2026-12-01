/**
 * Tenant bootstrap.
 *
 * A brand new operator cannot do anything useful until one thing exists:
 * the chart of accounts their ledger posts into. Without it the first
 * invoice fails, and a self-service signup produces a tenant that looks
 * fine and then breaks the moment it tries to bill somebody.
 *
 * WHAT IS NOT HERE ANY MORE
 *
 * Starter plans. They used to be, and they were wrong.
 *
 * A plan is the operator's own product: the name their customers see, the
 * price they charge, the speed they sell. A platform that creates plans
 * on an operator's behalf is making a business decision for them, and it
 * makes it badly — "Home 5 Mbps" at KSh 1,500 is a guess about somebody
 * else's market, sitting on the shelf of a real operator who sells
 * "Siemax Unlimited" at KSh 2,000 to the people who live on the hills.
 *
 * So a new operator starts with an empty shelf and a working ledger, and
 * the first thing they do is write down what they actually sell. The
 * chart of accounts is the platform's, because the ledger's accounts are
 * structural; the plans are theirs.
 */

export interface LedgerAccountSeed {
  code: string;
  name: string;
  type: "asset" | "liability" | "revenue" | "expense" | "equity";
}

export const LEDGER_ACCOUNTS: readonly LedgerAccountSeed[] = [
  { code: "1000", name: "Cash on Hand", type: "asset" },
  { code: "1100", name: "M-Pesa Float", type: "asset" },
  { code: "1200", name: "Accounts Receivable", type: "asset" },
  { code: "2000", name: "Deferred Revenue", type: "liability" },
  { code: "2100", name: "VAT Output", type: "liability" },
  { code: "4000", name: "Subscription Revenue", type: "revenue" },
  { code: "5000", name: "Bandwidth Cost", type: "expense" },
] as const;

/**
 * Create the chart of accounts for a tenant.
 *
 * Written against a transaction client so it composes with the signup
 * transaction: a tenant is never left with a half-built chart of accounts.
 *
 * IT SETS THE TENANT CONTEXT ITSELF
 *
 * The ledger accounts are a tenant-scoped table, and their row-level
 * security is FORCED, so a write without app.tenant_id set is rejected by
 * the policy. The signup transaction cannot set it, because at that point
 * the tenant row does not exist yet.
 *
 * So this function sets it, in the same transaction, before it writes.
 * That is the only place in the platform that knows the tenant id before
 * the tenant exists, and it is exactly the place that needed to know.
 */
export async function bootstrapTenant(
  tx: {
    $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
    ledgerAccount: {
      upsert(args: unknown): Promise<unknown>;
      createMany(args: unknown): Promise<unknown>;
    };
    plan?: {
      upsert(args: unknown): Promise<unknown>;
      createMany(args: unknown): Promise<unknown>;
    };
  },
  tenantId: string,
  options: { mode?: "upsert" | "create" } = {},
): Promise<{ accounts: number; plans: number }> {
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;

  /**
   * A brand new tenant has no accounts, so the rows can be inserted in one
   * statement instead of seven round trips. On a remote database that is
   * the difference between a signup that feels instant and one that feels
   * broken.
   */
  if (options.mode === "create") {
    await tx.ledgerAccount.createMany({
      data: LEDGER_ACCOUNTS.map((account) => ({
        tenantId,
        code: account.code,
        name: account.name,
        type: account.type,
      })),
      skipDuplicates: true,
    });

    return { accounts: LEDGER_ACCOUNTS.length, plans: 0 };
  }

  for (const account of LEDGER_ACCOUNTS) {
    await tx.ledgerAccount.upsert({
      where: { tenantId_code: { tenantId, code: account.code } },
      update: {},
      create: {
        tenantId,
        code: account.code,
        name: account.name,
        type: account.type,
      },
    });
  }

  return { accounts: LEDGER_ACCOUNTS.length, plans: 0 };
}
