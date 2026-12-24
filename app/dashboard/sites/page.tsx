import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { PageHeader, EmptyState } from "@/components/ui";
import { SiteManagementTable } from "@/components/site-management-table";

export const dynamic = "force-dynamic";

export default async function SitesPage() {
  const session = await requireStaff("/dashboard/sites");

  const sites = await withTenant(session.tenantId, (tx) =>
    tx.site.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        code: true,
        region: true,
        address: true,
        timezone: true,
        routers: {
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            ipAddress: true,
            nasName: true,
            healthStatus: true,
          },
        },
      },
    }),
  );

  return (
    <>
      <PageHeader title="Sites" />
      {sites.length === 0 ? (
        <EmptyState message="No sites have been created in this workspace yet." />
      ) : (
        <SiteManagementTable sites={sites} />
      )}
    </>
  );
}
