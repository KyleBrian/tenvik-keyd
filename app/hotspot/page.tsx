import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { resolveHotspotTenant, resolveHotspotTenantByRouterHost } from "@/lib/hotspot/portal";

export const dynamic = "force-dynamic";

/**
 * This page is on the customer's phone, not on the marketing site. It
 * carries no platform name and is not indexed: a page that redirects to
 * the operator's portal has nothing of its own to say.
 */
export const metadata: Metadata = {
  title: { absolute: "WiFi" },
  robots: { index: false, follow: false },
};

/**
 * The portal without an operator in the path.
 *
 * An operator who points their hotspot at the bare domain — because that
 * is what their router will accept — sends customers to "/login" with the
 * access point's address in the URL. The middleware rewrites that to
 * here, and this page works out whose network the customer is standing in
 * from the address of the router.
 *
 * So the operator is identified from the router, and the customer lands on
 * the same portal they would have reached by name.
 */
export default async function HotspotIndexPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;

  const named = typeof query.tenant === "string" ? query.tenant : "";
  let tenant = named ? await resolveHotspotTenant(named) : null;

  if (!tenant) {
    const link = typeof query["link-login"] === "string" ? query["link-login"] : "";
    const host = safeHost(link);
    if (host) tenant = await resolveHotspotTenantByRouterHost(host);
  }

  if (!tenant) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F2EC] px-gutter">
        <div className="max-w-sm text-center">
          <h1 className="text-[20px] font-semibold text-[#14181B]">
            This portal is not set up
          </h1>
          <p className="mt-2 text-[14.5px] leading-relaxed text-[#6C7580]">
            Connect to the wifi network again, and the right login page will
            open.
          </p>
        </div>
      </div>
    );
  }

  const target = new URL(`/hotspot/${tenant.slug}`, "http://localhost");
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") target.searchParams.set(key, value);
  }
  redirect(`${target.pathname}${target.search}`);
}

/** The host out of a URL, or null. */
function safeHost(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}
