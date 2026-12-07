import { requireStaff } from "@/lib/auth";
import { listNasDevices, listPlans } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { hotspotBranding, portalUrlOrNull } from "@/lib/hotspot/portal";
import { readMpesaSettings } from "@/lib/mpesa-settings";
import { Card, PageHeader } from "@/components/ui";
import { HotspotSettings } from "@/components/hotspot-settings";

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
  const [devices, plans, branding, tenant, mpesa] = await Promise.all([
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
  ]);
  const canBuyOnline = Boolean(
    mpesa.environment === "production" &&
    mpesa.paybill.trim() && mpesa.consumerKey.trim() && mpesa.hasConsumerSecret && mpesa.hasPasskey,
  );

  const portal = portalUrlOrNull(tenant?.slug ?? "");

  return (
    <>
      <PageHeader
        title="Hotspot portal"
        description="The page your customers see on their phone when they join the wifi"
      />

      {/* No public address means no portal address to copy to a router and
          no callback address for Safaricom to call. Saying so is more use
          to the operator than a page that failed to render. */}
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
        canBuyOnline={canBuyOnline}
        branding={{
          portalTitle: branding.portalTitle,
          tagline: branding.tagline,
          logoUrl: branding.logoUrl ?? "",
          accent: branding.accent,
          supportPhone: branding.supportPhone ?? "",
          supportEmail: branding.supportEmail ?? "",
          showPackages: branding.showPackages,
        }}
        plans={plans.map((plan) => ({
          id: plan.id,
          name: plan.name,
          description: plan.description,
          priceMinor: plan.priceMinor.toString(),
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
          <ul className="space-y-2 text-sm text-zinc-400">
            <li>
              <span className="text-zinc-200">Use a voucher.</span> The
              customer enters the code from the counter. The portal confirms
              that the router has applied access before it says the customer
              is ready to connect.
            </li>
            <li>
              <span className="text-zinc-200">{canBuyOnline ? "Buy a package." : "Choose a package."}</span>{" "}
              {canBuyOnline
                ? "Customers approve the M-Pesa prompt; access appears after settlement and router provisioning are confirmed."
                : "Customers ask the provider for a voucher. Online payments can be enabled later."}
            </li>
          </ul>
          <p className="mt-3 text-xs text-zinc-500">
            Phone-only account recovery is not enabled yet. Ownership must be
            verified before an existing service can be restored by phone
            number; customers can use a voucher, buy a new package, or contact
            the provider&apos;s support team.
          </p>
          <p className="mt-3 text-xs text-zinc-500">
            On a router with mac-cookie switched on, a customer who comes back
            to the wifi is logged in without being asked for anything at all.
          </p>
        </Card>
      </div>
    </>
  );
}
