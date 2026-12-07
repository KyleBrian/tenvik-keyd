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
 * The first-run network journey:
 *
 * 1. Add the router identity to its site.
 * 2. Generate the one-time site-runtime code and enrol the Windows client.
 * 3. Validate the router locally, then use the site collector for discovery.
 *
 * Advanced RouterOS checks live behind a disclosure so the first connection
 * stays short and understandable.
 */
export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const [devices, sites] = await Promise.all([
    listNasDevices(session),
    withTenant(session.tenantId, (tx) => tx.site.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    })),
  ]);
  const firstRun = devices.length === 0;

  return (
    <>
      <PageHeader
        title={firstRun ? "Connect your router" : "Network"}
        description={
          firstRun
            ? "Add your MikroTik, connect the Windows client and verify the router. Tenvik guides you through it."
            : "The MikroTik routers that serve your subscribers."
        }
      />

      <NetworkConsole
        sites={sites}
        devices={devices.map((d) => ({
          ...d,
          lastVerifiedAt: d.lastVerifiedAt
            ? d.lastVerifiedAt.toISOString()
            : null,
        }))}
      />

      <div className="my-4">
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

      <DeviceDiscoveryCard canManageNetwork={can(session.role, "manageNetwork")} />
    </>
  );
}
