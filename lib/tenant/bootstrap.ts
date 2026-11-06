/**
 * Tenant bootstrap.
 *
 * A brand new operator cannot do anything useful until two things exist: the
 * chart of accounts their ledger posts into, and a starter set of plans.
 *
 * Both used to live in the seed file, which meant a self-service signup
 * produced a tenant that looked fine and then failed the first time it
 * tried to bill somebody — the ledger accounts simply were not there. The
 * definitions now live here, and the seed calls the same function, so the
 * two cannot drift apart.
 */

export interface LedgerAccountSeed {
  code: string;
  name: string;
  type: "asset" | "liability" | "revenue" | "expense" | "equity";
}

export interface PlanSeed {
  name: string;
  slug: string;
  priceMinor: bigint;
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: bigint;
  radiusGroup: string;
  description?: string;
  /**
   * Whether this package is sold on the hotspot portal.
   *
   * A new operator gets one packet on the shelf, so the portal has
   * something on it the moment they sign up rather than an empty page.
   */
  isHotspot?: boolean;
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

const GIGABYTE = 1024n * 1024n * 1024n;

export const STARTER_PLANS: readonly PlanSeed[] = [
  {
    name: "Home 5 Mbps",
    slug: "home-5mbps",
    priceMinor: 150000n,
    downloadKbps: 5000,
    uploadKbps: 1000,
    dataCapBytes: 100n * GIGABYTE,
    radiusGroup: "plan-5m",
    description: "5 Mbps down, 1 Mbps up, 100 GB a month",
  },
  {
    name: "Home 10 Mbps",
    slug: "home-10mbps",
    priceMinor: 250000n,
    downloadKbps: 10000,
    uploadKbps: 2000,
    dataCapBytes: 200n * GIGABYTE,
    radiusGroup: "plan-10m",
    description: "10 Mbps down, 2 Mbps up, 200 GB a month",
  },
  {
    name: "Business 20 Mbps",
    slug: "business-20mbps",
    priceMinor: 500000n,
    downloadKbps: 20000,
    uploadKbps: 5000,
    dataCapBytes: 500n * GIGABYTE,
    radiusGroup: "plan-20m",
    description: "20 Mbps down, 5 Mbps up, 500 GB a month",
  },
  {
    name: "Hotspot Daily",
    slug: "hotspot-daily",
    priceMinor: 5000n,
    downloadKbps: 2000,
    uploadKbps: 1000,
    dataCapBytes: 2n * GIGABYTE,
    radiusGroup: "plan-hotspot",
    description: "2 Mbps, 2 GB, valid for 24 hours",
    isHotspot: true,
  },
  {
    name: "Free Trial 14 Days",
    slug: "free-trial",
    priceMinor: 0n,
    downloadKbps: 2000,
    uploadKbps: 1000,
    dataCapBytes: 10n * GIGABYTE,
    radiusGroup: "trial",
    description: "14 days free, for a new line",
  },
] as const;

/**
 * Create the chart of accounts and starter plans for a tenant.
 *
 * Written against a transaction client so it composes with the signup
 * transaction: a tenant is never left with a half-built chart of accounts.
 *
 * IT SETS THE TENANT CONTEXT ITSELF
 *
 * The ledger accounts and the plans are tenant-scoped tables, and their
 * row-level security is FORCED (migration 0010), so a write without
 * app.tenant_id set is rejected by the policy. The signup transaction
 * cannot set it, because at that point the tenant row does not exist yet.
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
    plan: {
      upsert(args: unknown): Promise<unknown>;
      createMany(args: unknown): Promise<unknown>;
    };
  },
  tenantId: string,
  options: { mode?: "upsert" | "create" } = {},
): Promise<{ accounts: number; plans: number }> {
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;

  /**
   * A brand new tenant has no accounts and no plans, so the rows can be
   * inserted in one statement instead of twelve round trips. On a remote
   * database that is the difference between a signup that feels instant and
   * one that feels broken.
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

    await tx.plan.createMany({
      data: STARTER_PLANS.map((plan) => ({
        tenantId,
        name: plan.name,
        slug: plan.slug,
        description: plan.description ?? plan.name,
        priceMinor: plan.priceMinor,
        downloadKbps: plan.downloadKbps,
        uploadKbps: plan.uploadKbps,
        dataCapBytes: plan.dataCapBytes,
        radiusGroup: plan.radiusGroup,
        isHotspot: plan.isHotspot ?? false,
      })),
      skipDuplicates: true,
    });

    return { accounts: LEDGER_ACCOUNTS.length, plans: STARTER_PLANS.length };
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

  for (const plan of STARTER_PLANS) {
    await tx.plan.upsert({
      where: { tenantId_slug: { tenantId, slug: plan.slug } },
      update: { isHotspot: plan.isHotspot ?? false },
      create: {
        tenantId,
        name: plan.name,
        slug: plan.slug,
        description: plan.description ?? plan.name,
        priceMinor: plan.priceMinor,
        downloadKbps: plan.downloadKbps,
        uploadKbps: plan.uploadKbps,
        dataCapBytes: plan.dataCapBytes,
        radiusGroup: plan.radiusGroup,
        isHotspot: plan.isHotspot ?? false,
      },
    });
  }

  return { accounts: LEDGER_ACCOUNTS.length, plans: STARTER_PLANS.length };
}
