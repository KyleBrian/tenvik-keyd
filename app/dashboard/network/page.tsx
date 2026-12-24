import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { can } from "@/lib/routes";
import { PageHeader } from "@/components/ui";
import { RouterManagement } from "@/components/router-management";
import { NetworkConnectorManagement } from "@/components/network-connector-management";
import { RemoteRouterChecks } from "@/components/remote-router-checks";

export const dynamic = "force-dynamic";

/** The primary router workspace. Sites are the only adjacent destination. */
export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const [sites, routers] = await Promise.all([
    withTenant(session.tenantId, (tx) =>
      tx.site.findMany({
        where: { tenantId: session.tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ),
    withTenant(session.tenantId, (tx) =>
      tx.nasDevice.findMany({
        where: { tenantId: session.tenantId, isActive: true, vendor: "mikrotik" },
        select: { id: true, name: true, nasName: true, ipAddress: true, siteId: true, connectorBinding: { select: { id: true } } },
        orderBy: { name: "asc" },
      }),
    ),
  ]);

  const remoteRouters = routers.map((router) => ({
    id: router.id,
    name: router.name,
    nasName: router.ipAddress ?? router.nasName,
    siteId: router.siteId,
    connectorBound: router.connectorBinding !== null,
  }));
  const canManageNetwork = can(session.role, "manageNetwork");

  return (
    <>
      <PageHeader
        title="Manage Routers"
        description="Register, monitor and maintain the MikroTik routers connected to this workspace."
        action={
          <Link
            href="/dashboard/sites"
            className="text-sm font-medium text-emerald-400 transition hover:text-emerald-300"
          >
            Sites
          </Link>
        }
      />
      <RouterManagement sites={sites} />
      <NetworkConnectorManagement
        sites={sites}
        routers={remoteRouters}
        canManage={canManageNetwork}
      />
      <RemoteRouterChecks
        routers={remoteRouters}
        canManage={canManageNetwork}
      />
    </>
  );
}
