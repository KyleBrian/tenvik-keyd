import { requireStaff } from "@/lib/auth";
import { listNasDevices, listSites } from "@/lib/data";
import { can } from "@/lib/routes";
import { PageHeader } from "@/components/ui";
import { RemoteRouterChecks } from "@/components/remote-router-checks";
import { NetworkConnectors } from "@/components/network-connectors";

export const dynamic = "force-dynamic";

export default async function RemoteNetworkPage() {
  const session = await requireStaff("/dashboard/network/remote");
  const devices = await listNasDevices(session);
  const sites = await listSites(session);

  return (
    <>
      <PageHeader
        title="Remote RouterOS checks"
        description="Read-only RouterOS checks executed by the integrated Tenvik site service, with results returned to your cloud dashboard."
      />
      <NetworkConnectors
        sites={sites.map((site) => ({ id: site.id, name: site.name }))}
        routers={devices.map((device) => ({
          id: device.id,
          name: device.name,
          nasName: device.nasName,
          siteId: device.siteId,
        }))}
        canManage={can(session.role, "manageNetwork")}
      />
      <RemoteRouterChecks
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
