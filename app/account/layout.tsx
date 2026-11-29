import { requireIdentity } from "@/lib/auth";
import { OrganisationsShell } from "@/components/organisations-shell";

/**
 * The account area's shell.
 *
 * The same shell as the organisation home — both are platform-level
 * surfaces about the person rather than about an organisation, and
 * having two shells would mean two navigations to keep in step.
 */
export default async function AccountLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireIdentity();

  return (
    <OrganisationsShell
      fullName={session.fullName}
      email={session.email}
      hasOrganisation={session.tenantId !== null}
    >
      {children}
    </OrganisationsShell>
  );
}
