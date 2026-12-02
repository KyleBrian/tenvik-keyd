/**
 * Read-only audit of duplicate ISP package names across Tenvik tenants.
 *
 * This script never edits or deletes plans. It reports linked subscription
 * and voucher counts so an operator can decide whether records are safe to
 * consolidate after reviewing the affected services.
 *
 * Run with: pnpm db:audit-duplicate-plans
 */

import { getPrisma, withTenant } from "@/lib/db";
import { normalizePlanName } from "@/lib/plans/normalize-name";

async function main() {
  const prisma = getPrisma();

  try {
    const tenants = await prisma.tenant.findMany({
      select: { id: true, name: true, slug: true },
      orderBy: { slug: "asc" },
    });

    const duplicateGroups: Array<{
      tenant: { id: string; name: string; slug: string };
      normalizedName: string;
      plans: Array<{
        id: string;
        name: string;
        slug: string;
        priceMinor: string;
        downloadKbps: number;
        uploadKbps: number;
        dataCapBytes: string;
        isActive: boolean;
        isHotspot: boolean;
        subscriptions: number;
        pendingSubscriptions: number;
        vouchers: number;
      }>;
    }> = [];

    for (const tenant of tenants) {
      const plans = await withTenant(tenant.id, (tx) =>
        tx.plan.findMany({
          where: { tenantId: tenant.id },
          orderBy: [{ name: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            name: true,
            slug: true,
            priceMinor: true,
            downloadKbps: true,
            uploadKbps: true,
            dataCapBytes: true,
            isActive: true,
            isHotspot: true,
            _count: {
              select: {
                subscriptions: true,
                pendingSubscriptions: true,
                vouchers: true,
              },
            },
          },
        }),
      );

      const groups = new Map<string, typeof plans>();
      for (const plan of plans) {
        const normalizedName = normalizePlanName(plan.name);
        if (!normalizedName) continue;

        const group = groups.get(normalizedName) ?? [];
        group.push(plan);
        groups.set(normalizedName, group);
      }

      for (const [normalizedName, group] of groups) {
        if (group.length < 2) continue;

        duplicateGroups.push({
          tenant,
          normalizedName,
          plans: group.map((plan) => ({
            id: plan.id,
            name: plan.name,
            slug: plan.slug,
            priceMinor: plan.priceMinor.toString(),
            downloadKbps: plan.downloadKbps,
            uploadKbps: plan.uploadKbps,
            dataCapBytes: plan.dataCapBytes.toString(),
            isActive: plan.isActive,
            isHotspot: plan.isHotspot,
            subscriptions: plan._count.subscriptions,
            pendingSubscriptions: plan._count.pendingSubscriptions,
            vouchers: plan._count.vouchers,
          })),
        });
      }
    }

    console.log(
      JSON.stringify(
        {
          tenantsScanned: tenants.length,
          duplicateGroupsFound: duplicateGroups.length,
          duplicateGroups,
          note: "Read-only report. No plans, subscriptions, or vouchers were changed.",
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(
    "Duplicate package audit failed:",
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
});
