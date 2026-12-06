import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listNasDevices } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { NetworkConsole } from "@/components/network-console";
import { DeviceDiscoveryCard } from "@/components/device-discovery";
import { NetworkConnectorManagement } from "@/components/network-connector-management";
import { can } from "@/lib/routes";

export const dynamic = "force-dynamic";

/**
 * The network.
 *
 * THE ROUTER COMES FIRST
 *
 * Tenvik bills the subscribers. The MikroTik decides whether they can
 * connect. So the router is the first thing an operator does, and this
 * page is the shortest thing they can be asked to do.
 *
 * FIND IT. ADOPT IT.
 *
 * The sweep looks across the operator's own private range for something
 * that answers the MikroTik API, and reports what it found. Nothing is
 * changed by looking. The operator picks the box, gives the password, and
 * the platform registers it against the site it was found at.
 *
 * THAT IS THE WHOLE PROCEDURE
 *
 * There was a five-step explanation here once, describing what the
 * platform writes into the router and what each failing check means. It
 * was accurate, and it was the reason people did not finish: five
 * paragraphs of mechanism in front of a technician who needs to type one
 * password.
 *
 * The wiring still happens — the packages become profiles, the accounts
 * become secrets, the CoA listener is opened — and the console still
 * reports it line by line when something did not take. But it is reported
 * AFTER the router is adopted, in the place where an operator who has a
 * problem goes looking for it, instead of before they have started.
 */
export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const devices = await listNasDevices(session);
  const firstRun = devices.length === 0;

  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: session.tenantId },
      select: { radiusServerIp: true },
    }),
  );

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
          <Link
            href="/dashboard/settings"
            className="text-xs font-medium text-emerald-400 hover:text-emerald-400"
          >
            RADIUS server settings
          </Link>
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
        <DeviceDiscoveryCard />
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

      <NetworkConnectorManagement
        routers={devices.map((device) => ({
          id: device.id,
          name: device.name,
          nasName: device.nasName,
        }))}
        canManage={can(session.role, "manageNetwork")}
      />
    </>
  );
}
