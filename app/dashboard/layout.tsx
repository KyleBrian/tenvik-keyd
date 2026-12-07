import { requireStaff } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { SetupDock } from "@/components/console/setup-dock";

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

  return (
    <AppShell
      role={session.role}
      tenantName={session.tenantName}
      fullName={session.fullName}
    >
      {children}
      <SetupDock />
    </AppShell>
  );
}
