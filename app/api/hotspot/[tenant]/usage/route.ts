import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { withTenant } from "@/lib/db";
import { resolveHotspotTenant } from "@/lib/hotspot/portal";
import { getHotspotGrant } from "@/lib/hotspot/session";

export const dynamic = "force-dynamic";

/**
 * Return usage for the current signed hotspot grant, keeping the fair-use allowance
 * separate from the independent hard HotSpot traffic quota.
 *
 * This is deliberately cookie-bound: a phone number or subscription ID by
 * itself is not enough to read a customer's usage. The signed grant binds
 * the request to one tenant, customer and subscription.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: slug } = await params;
  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) {
    return json({ error: "this portal is not set up" }, { status: 404 });
  }

  const limited = await limit(req, BUDGETS.general, { tenantId: tenant.id });
  if (limited) return limited;

  const grant = await getHotspotGrant();
  if (!grant || grant.tenantId !== tenant.id) {
    return json({ error: "open your hotspot portal session to view usage" }, { status: 401 });
  }

  const snapshot = await withTenant(tenant.id, async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: {
        id: grant.subscriptionId,
        tenantId: tenant.id,
        customerId: grant.customerId,
        accessType: "hotspot",
      },
      select: {
        status: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
        plan: {
          select: {
            dataCapBytes: true,
            hotspotDataLimitBytes: true,
            fairUseEnabled: true,
            fairUseAction: true,
          },
        },
      },
    });

    if (!subscription) return null;

    const rollups = await tx.usageRollup.findMany({
      where: {
        tenantId: tenant.id,
        subscriptionId: grant.subscriptionId,
        periodStart: {
          gte: subscription.currentPeriodStart,
          lt: subscription.currentPeriodEnd,
        },
      },
      select: {
        inputOctets: true,
        outputOctets: true,
        updatedAt: true,
        estimated: true,
      },
    });

    const usageBytes = rollups.reduce(
      (total, row) => total + row.inputOctets + row.outputOctets,
      0n,
    );
    const latest = rollups.reduce<Date | null>(
      (value, row) => (!value || row.updatedAt > value ? row.updatedAt : value),
      null,
    );

    return {
      status: subscription.status,
      usageBytes: rollups.length > 0 ? usageBytes.toString() : null,
      dataCapBytes: subscription.plan.dataCapBytes.toString(),
      hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes.toString(),
      fairUseEnabled: subscription.plan.fairUseEnabled,
      fairUseAction: subscription.plan.fairUseAction,
      usageUpdatedAt: latest?.toISOString() ?? null,
      usageEstimated: rollups.some((row) => row.estimated),
      currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
    };
  });

  if (!snapshot) {
    return json({ error: "this hotspot service could not be found" }, { status: 404 });
  }

  return json(snapshot, {
    headers: { "cache-control": "no-store" },
  });
}
