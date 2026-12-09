import { requireStaff } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { SetupDock } from "@/components/console/setup-dock";
import { withTenant } from "@/lib/db";

/**
 * Every dashboard page renders inside this layout, so the auth check and the
 * tenant-scoped shell are applied in exactly one place. A new page under
 * /dashboard inherits protection automatically — there is no way to forget it.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // requireStaff() redirects when there is no valid session.
  const session = await requireStaff();

  const unreadMessages = await withTenant(session.tenantId, (tx) =>
    tx.portalMessage.count({
      where: {
        tenantId: session.tenantId,
        sender: "customer",
        readAt: null,
      },
    }),
  );

  return (
    <AppShell
      role={session.role}
      tenantName={session.tenantName}
      fullName={session.fullName}
      unreadMessages={unreadMessages}
    >
      {children}
      <SetupDock />
    </AppShell>
  );
}
