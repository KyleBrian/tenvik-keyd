import { requireStaff } from "@/lib/auth";
import { listNasDevices, listPlans } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { hotspotBranding, portalUrlOrNull } from "@/lib/hotspot/portal";
import { requestOriginOrNull } from "@/lib/request-origin";
import { readMpesaSettings } from "@/lib/mpesa-settings";
import { priceForSalesChannel } from "@/lib/plans/pricing";
import { Card, PageHeader } from "@/components/ui";
import { HotspotSettings } from "@/components/hotspot-settings";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";

export const dynamic = "force-dynamic";

/**
 * The hotspot portal.
 *
 * The page a customer sees on their phone when their phone joins the wifi.
 * It is the operator's front door, so it is on the operator's domain, in
 * the operator's colours, with the operator's phone number on it.
 *
 * This console page is where it is set up:
 *
 *   - the portal's address, and what to put on the router
 *   - what it looks like
 *   - which packages are on the shelf
 *   - and the one button that points a router at it
 */
export default async function HotspotPortalPage() {
  const session = await requireStaff("/dashboard/hotspot");
  const loaded = await loadTogether([
    listNasDevices(session),
    listPlans(session),
    hotspotBranding(session.tenantId),
    withTenant(session.tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: session.tenantId },
        select: { slug: true, name: true },
      }),
    ),
    readMpesaSettings(session.tenantId),
  ] as const);

  const header = (
    <PageHeader
      title="Hotspot portal"
      description="The page your customers see on their phone when they join the wifi"
    />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Hotspot portal" />
      </>
    );
  }

  const [devices, plans, branding, tenant, mpesa] = loaded.value;

  const canBuyOnline = Boolean(
    mpesa.environment === "production" &&
      mpesa.paybill.trim() &&
      mpesa.consumerKey.trim() &&
      mpesa.hasConsumerSecret &&
      mpesa.hasPasskey,
  );

  // The address the operator is using now, so the copy button and the
  // router setup agree. APP_URL remains the fallback for a request with no
  // host of its own.
  const requestOrigin = await requestOriginOrNull();
  const portal =
    requestOrigin && tenant?.slug
      ? `${requestOrigin}/hotspot/${tenant.slug}`
      : portalUrlOrNull(tenant?.slug ?? "");

  return (
    <>
      {/* No public address means no portal address to copy to a router and
          no callback address for Safaricom to call. Saying so is more use
          to the operator than a page that failed to render. */}
      {header}

      {portal === null ? (
        <div className="mb-4 rounded-panel border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          This deployment has no public address set, so the address of the
          portal cannot be shown and M-Pesa cannot call back to confirm a
          payment. Set the public URL of this deployment and this page will
          fill in.
        </div>
      ) : null}

      <HotspotSettings
        portalUrl={portal ?? ""}
        operatorName={tenant?.name ?? ""}
        branding={{
          portalTitle: branding.portalTitle,
          tagline: branding.tagline,
          logoUrl: branding.logoUrl ?? "",
          accent: branding.accent,
          supportPhone: branding.supportPhone ?? "",
          supportEmail: branding.supportEmail ?? "",
          showPackages: branding.showPackages,
          notes: branding.notes ?? "",
        }}
        plans={plans.filter((plan) => plan.prepaidEnabled && plan.supportsHotspot).map((plan) => ({
          id: plan.id,
          name: plan.name,
          description: plan.description,
          priceMinor: priceForSalesChannel(plan, "prepaid").toString(),
          downloadKbps: plan.downloadKbps,
          uploadKbps: plan.uploadKbps,
          dataCapBytes: plan.dataCapBytes.toString(),
          sessionTimeoutSeconds: plan.sessionTimeoutSeconds,
          onlineTimeLimitSeconds: plan.onlineTimeLimitSeconds,
          maxDevices: plan.maxDevices,
          hotspotDataLimitBytes: plan.hotspotDataLimitBytes.toString(),
          validityDays: plan.validityDays,
          isActive: plan.isActive,
          isHotspot: plan.isHotspot,
        }))}
        routers={devices.map((device) => ({
          id: device.id,
          name: device.name,
          host: device.ipAddress ?? device.nasName,
          hotspotPortal: device.hotspotPortal,
        }))}
      />

      <div className="mt-4">
        <Card title="What the customer sees">
          <ul className="space-y-1.5 text-sm text-zinc-400">
            <li>Voucher code from the counter → access.</li>
            <li>
              {canBuyOnline
                ? "Package → M-Pesa prompt → access."
                : "Package → voucher from the provider."}
            </li>
            <li>Phone-number recovery: available — scan a number for an existing package.</li>
          </ul>
        </Card>
      </div>

    </>
  );
}
