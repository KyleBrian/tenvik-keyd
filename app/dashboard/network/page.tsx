import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { RouterManagement } from "@/components/router-management";

export const dynamic = "force-dynamic";

/** The primary router workspace. Sites are the only adjacent destination. */
export default async function NetworkPage() {
  const session = await requireStaff("/dashboard/network");
  const sites = await withTenant(session.tenantId, (tx) =>
    tx.site.findMany({
      where: { tenantId: session.tenantId, isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  );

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
    </>
  );
}
