import { requireStaff } from "@/lib/auth";
import { listNasDevices } from "@/lib/data";
import { can } from "@/lib/routes";
import { PageHeader } from "@/components/ui";
import { withTenant } from "@/lib/db";
import { RemoteRouterChecks } from "@/components/remote-router-checks";
import { NetworkConnectors } from "@/components/network-connectors";

export const dynamic = "force-dynamic";

export default async function RemoteNetworkPage() {
  const session = await requireStaff("/dashboard/network/remote");
  const [devices, sites] = await Promise.all([
    listNasDevices(session),
    withTenant(session.tenantId, (tx) => tx.site.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    })),
  ]);

  return (
    <>
      <PageHeader
        title="Remote RouterOS checks"
        description="Read-only RouterOS checks executed by the integrated Tenvik site service, with results returned to your cloud dashboard."
      />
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
