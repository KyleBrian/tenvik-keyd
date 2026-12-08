import Link from "next/link";

import { requireStaff } from "@/lib/auth";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { RouterSetupGuide } from "@/components/router-setup-guide";

export const dynamic = "force-dynamic";

/**
 * The router setup guide.
 *
 * For the operator who has a MikroTik on the desk and has never wired one
 * into a platform: the same seven things, in order, with the exact
 * RouterOS command to type at each one. The later steps are observed —
 * adoption and a reporting connector tick themselves — so the guide can
 * be trusted as a statement of where the setup actually is.
 */
export default async function RouterSetupGuidePage() {
  const session = await requireStaff("/dashboard/network/guide");
  const [devices, connector] = await Promise.all([
    listNasDevices(session),
    withTenant(session.tenantId, (tx) =>
      tx.networkConnector.findFirst({
        where: { status: "online", revokedAt: null },
        select: { name: true, lastSeenAt: true },
        orderBy: { lastSeenAt: "desc" },
      }),
    ),
  ]);

  const connectorOnline = Boolean(
    connector &&
      connector.lastSeenAt &&
      connector.lastSeenAt.getTime() > Date.now() - 2 * 60 * 1000,
  );

  return (
    <>
      <PageHeader
        eyebrow="Setup guide"
        title="MikroTik, start to finish"
        description="Nine steps from a box with a cable in it to accounts on the router, for PPPoE and HotSpot. Follow them in order; the platform ticks the ones it can see for itself."
        action={
          <Link
            href="/dashboard/network"
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Network console
          </Link>
        }
      />
      <RouterSetupGuide
        storageKey={`tenvik.router-guide.${session.tenantId}`}
        routerCount={devices.length}
        connectorOnline={connectorOnline}
      />
    </>
  );
}
