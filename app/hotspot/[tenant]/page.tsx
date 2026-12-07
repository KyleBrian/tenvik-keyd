import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  hotspotBranding,
  hotspotGrantDetails,
  hotspotPackages,
  resolveHotspotTenant,
  resolveHotspotRouterByHost,
  routerLoginUrl,
  destination,
} from "@/lib/hotspot/portal";
import { getHotspotGrant } from "@/lib/hotspot/session";
import { routerOsChapResponse } from "@/lib/hotspot/router-binding";
import { readMpesaSettings } from "@/lib/mpesa-settings";
import { HotspotPortal } from "@/components/hotspot-portal";

export const dynamic = "force-dynamic";

/**
 * The hotspot portal.
 *
 * The page a customer lands on when their phone opens the wifi network. It
 * is public, it is on the operator's own domain, and it is the operator's
 * own brand.
 *
 * THE QUERY STRING
 *
 * MikroTik sends the customer here with the address it wanted them to reach
 * and the address of the access point. Both are read, and both are handed
 * back at the end: the customer is sent to the router's own login with the
 * credentials in it, so they end up with a session on the wifi rather than
 * with a page that says they are connected.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenant: string }>;
}): Promise<Metadata> {
  const { tenant: slug } = await params;
  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) {
    return { title: { absolute: "WiFi" }, robots: { index: false, follow: false } };
  }

  const branding = await hotspotBranding(tenant.id);

  /**
   * The portal is the operator's front door, so everything a browser or a
   * messaging app can read off this page belongs to the operator.
   *
   * The root layout's metadata — "Tenvik — billing software for internet
   * service providers", the Open Graph card, the Twitter card — is for the
   * marketing site. Inherited here it would put the platform's name in a
   * customer's phone, on the tab they read while they pay for data. Every
   * field is therefore set explicitly, and the title is absolute so the
   * " · Tenvik" template does not come back.
   */
  // The operator names their own portal. When they have not, the tenant
  // name stands in — with "WiFi" after it, because "Demo Broadband Ltd" on
  // its own tells a customer nothing about what they just connected to.
  const name =
    branding.portalTitle && branding.portalTitle !== "WiFi"
      ? branding.portalTitle
      : `${tenant.name} WiFi`;
  const description = branding.tagline || "Connect to the internet.";

  return {
    title: { absolute: name },
    description,
    applicationName: name,
    robots: { index: false, follow: false },
    openGraph: {
      type: "website",
      siteName: name,
      title: name,
      description,
    },
    twitter: {
      card: "summary",
      title: name,
      description,
    },
  };
}

export default async function HotspotPortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenant: slug } = await params;
  const query = await searchParams;

  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) notFound();

  const [branding, packages, mpesa] = await Promise.all([
    hotspotBranding(tenant.id),
    hotspotPackages(tenant.id),
    readMpesaSettings(tenant.id),
  ]);
  const canBuyOnline = Boolean(
    mpesa.environment === "production" &&
    mpesa.paybill.trim() && mpesa.consumerKey.trim() && mpesa.hasConsumerSecret && mpesa.hasPasskey,
  );

  const grant = await getHotspotGrant();
  const mine = grant && grant.tenantId === tenant.id ? grant : null;

  const details = mine ? await hotspotGrantDetails(mine) : null;

  /**
   * The name on the portal.
   *
   * The operator names their own portal when they have. When they have
   * not, the tenant name stands in — with "WiFi" after it, because
   * "Demo Broadband Ltd" on its own tells a customer nothing about what
   * they just connected to. The same rule the page title uses, so the
   * tab and the header say the same thing.
   */
  const portalTitle =
    branding.portalTitle && branding.portalTitle !== "WiFi"
      ? branding.portalTitle
      : `${tenant.name} WiFi`;

  const urlParams = new URLSearchParams(
    Object.entries(query).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value] as [string, string]] : [],
    ),
  );
  const linkLogin = urlParams.get("link-login");
  const requestedRouterId = urlParams.get("routerId");
  const router = linkLogin
    ? await resolveHotspotRouterByHost(linkLogin, tenant.id, requestedRouterId)
    : null;
  const verifiedLoginUrl = router ? routerLoginUrl(urlParams, router) : null;
  const chapId = urlParams.get("chap-id");
  const chapChallenge = urlParams.get("chap-challenge");
  const chapResponse = details
    ? routerOsChapResponse(chapId, details.password, chapChallenge)
    : null;

  return (
    <HotspotPortal
      tenant={tenant.slug}
      routerId={router?.id ?? null}
      routerLoginUrl={verifiedLoginUrl}
      chapId={chapId}
      chapChallenge={chapChallenge}
      canBuyOnline={canBuyOnline}
      destination={destination(urlParams)}
      branding={{ ...branding, portalTitle }}
      packages={packages.map((pack) => ({
        id: pack.id,
        name: pack.name,
        description: pack.description,
        priceMinor: pack.priceMinor.toString(),
        downloadKbps: pack.downloadKbps,
        uploadKbps: pack.uploadKbps,
        dataCapBytes: pack.dataCapBytes.toString(),
        validityDays: pack.validityDays,
        sessionTimeoutSeconds: pack.sessionTimeoutSeconds,
        onlineTimeLimitSeconds: pack.onlineTimeLimitSeconds,
        maxDevices: pack.maxDevices,
        hotspotDataLimitBytes: pack.hotspotDataLimitBytes.toString(),
      }))}
      grant={
        details && mine
          ? {
              username: details.username,
              password: details.password,
              chapResponse,
              planName: details.planName,
              expiresAt: details.expiresAt.toISOString(),
              routerLoginUrl: verifiedLoginUrl,
              destination: destination(urlParams),
            }
          : null
      }
    />
  );
}
