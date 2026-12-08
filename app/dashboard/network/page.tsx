import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { can } from "@/lib/routes";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { NetworkConsole } from "@/components/network-console";
import { DeviceDiscoveryCard } from "@/components/device-discovery";
import { NetworkConnectors } from "@/components/network-connectors";

export const dynamic = "force-dynamic";

/**
 * The network.
 *
 * THE ROUTER COMES FIRST
 *
 * Tenvik bills the subscribers. The MikroTik decides whether they can
 * connect. So the router is the first thing an operator does.
 *
 * FIND IT. ADOPT IT.
 *
 * The sweep looks across the operator's own private range for something
 * that answers the MikroTik API, and reports what it found. Nothing is
 * changed by looking. The operator picks the box, gives the password, and
 * the platform registers it against the site it was found at.
 *
 * THEN THE CLIENT THAT DOES THE WRITING
 *
 * The cloud never dials a private address. A Windows connector runs on the
 * operator's LAN, holds an outbound connection, and writes into the router
 * from inside. Enrolling it is a one-time code, and it is the step that
 * makes Apply, Verify and Test reach a router the platform cannot route to.
 *
 * The wiring still happens — the packages become profiles, the accounts
 * become secrets, the CoA listener is opened — and the console reports it
 * line by line when something did not take.
 */
export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const [devices, sites] = await Promise.all([
    listNasDevices(session),
    withTenant(session.tenantId, (tx) =>
      tx.site.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ),
  ]);
  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: session.tenantId },
      select: { radiusServerIp: true },
    }),
  );
  const firstRun = devices.length === 0;

  return (
    <>
      <PageHeader
        title={firstRun ? "Connect your router" : "Network"}
        description={
          firstRun
            ? "Find the MikroTik on your network, give the platform the password, and it takes it from there."
            : "The MikroTik routers that serve your subscribers."
        }
        action={
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard/network/guide"
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              Setup guide
            </Link>
            <Link
              href="/dashboard/settings"
              className="text-xs font-medium text-emerald-400 hover:text-emerald-400"
            >
              RADIUS server settings
            </Link>
          </div>
        }
      />

      {/*
        The scanner comes first, always. It sweeps the operator's own
        private range for anything that answers the MikroTik API, and it
        also asks the routers the platform already manages what is around
        them — so a box in a room the platform cannot route to is still
        found. It reports what it found and changes nothing.
      */}
      <div className="mb-4">
        <DeviceDiscoveryCard canManageNetwork={can(session.role, "manageNetwork")} />
      </div>

      <NetworkConsole
        devices={devices.map((d) => ({
          ...d,
          lastVerifiedAt: d.lastVerifiedAt
            ? d.lastVerifiedAt.toISOString()
            : null,
        }))}
        tenantRadiusServerIp={tenant?.radiusServerIp ?? null}
      />

      <div className="mt-4">
        <NetworkConnectors
          sites={sites}
          routers={devices.map((device) => ({
            id: device.id,
            siteId: device.siteId,
            name: device.name,
            nasName: device.nasName,
          }))}
          canManage={can(session.role, "manageNetwork")}
        />
      </div>
    </>
  );
}
