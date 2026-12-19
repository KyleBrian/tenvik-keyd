import { json } from "@/lib/http";
import { withTenant } from "@/lib/db";
import { resolveHotspotTenant } from "@/lib/hotspot/portal";
import { getHotspotGrant } from "@/lib/hotspot/session";
import { readFairUseSettings } from "@/lib/settings";
import { resolveFairUsePolicy } from "@/lib/usage/fup";

export const dynamic = "force-dynamic";

/**
 * The customer's own usage, for the page they land on after buying.
 *
 * The portal's "connected" screen has always asked for this endpoint and
 * the endpoint did not exist, so the panel under the voucher showed a
 * failed request for every customer who connected. The page asked the
 * right question; nobody had answered it.
 *
 * The answer comes from the usage rollups the RADIUS accounting job
 * writes, scoped to the subscription the signed grant names. A grant for
 * another operator, or for a subscription in another tenant, is refused:
 * the cookie is signed, and the tenant is part of what is signed.
 *
 * `usageBytes` is null when nothing has been measured yet — a customer
 * who connected a minute ago has a subscription, a plan cap and no
 * rollup. The portal renders that as "Usage not measured" rather than as
 * zero, because zero is a claim and null is not.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: slug } = await params;
  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) {
    return json({ error: "this portal is not set up" }, { status: 404 });
  }

  const grant = await getHotspotGrant();
  if (!grant) {
    return json({ error: "no access on this device" }, { status: 401 });
  }
  if (grant.tenantId !== tenant.id) {
    return json({ error: "no access on this device" }, { status: 404 });
  }

  const subscription = await withTenant(tenant.id, (tx) =>
    tx.subscription.findFirst({
      where: { id: grant.subscriptionId, tenantId: tenant.id },
      select: {
        status: true,
        currentPeriodEnd: true,
        plan: {
          select: {
            dataCapBytes: true,
            hotspotDataLimitBytes: true,
            fairUseEnabled: true,
            fairUseAccess: true,
            fairUseAction: true,
            fairUseThrottleKbps: true,
          },
        },
      },
    }),
  );

  if (!subscription) {
    return json({ error: "that service could not be found" }, { status: 404 });
  }

  const [rollups, tenantFairUse] = await Promise.all([
    withTenant(tenant.id, (tx) =>
      tx.usageRollup.findMany({
      where: {
        tenantId: tenant.id,
        subscriptionId: grant.subscriptionId,
        periodEnd: { gte: subscription.currentPeriodEnd ?? new Date(0) },
      },
      select: {
        inputOctets: true,
        outputOctets: true,
        estimated: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      }),
    ),
    readFairUseSettings(tenant.id),
  ]);

  const fairUsePolicy = resolveFairUsePolicy(subscription.plan, tenantFairUse);
  const usageRollups = rollups as Array<{
    inputOctets: bigint;
    outputOctets: bigint;
    estimated: boolean;
    updatedAt: Date;
  }>;
  const total = usageRollups.reduce(
    (sum, row) => sum + row.inputOctets + row.outputOctets,
    0n,
  );

  return json({
    usageBytes: usageRollups.length === 0 ? null : total.toString(),
    dataCapBytes: subscription.plan.dataCapBytes.toString(),
    hotspotDataLimitBytes: subscription.plan.hotspotDataLimitBytes.toString(),
    fairUseEnabled: fairUsePolicy.enabled && (fairUsePolicy.access === "both" || fairUsePolicy.access === "hotspot"),
    fairUseAction: fairUsePolicy.action,
    usageUpdatedAt: usageRollups[0]?.updatedAt.toISOString() ?? null,
    usageEstimated: usageRollups.some((row) => row.estimated),
    currentPeriodEnd: (subscription.currentPeriodEnd ?? new Date()).toISOString(),
    status: subscription.status,
  });
}
