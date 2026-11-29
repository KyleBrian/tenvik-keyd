import { requireIdentity } from "@/lib/auth";
import { OrganisationsShell } from "@/components/organisations-shell";

/**
 * The platform area's shell.
 *
 * requireIdentity() — not requireStaff(). A person who has signed up
 * and has not joined an organisation yet has a valid session and no
 * organisation in it, and this is where they create one. Requiring an
 * organisation here would lock the people the platform most needs to
 * help out of the very page that helps them.
 *
 * The console is a different matter: it stays exactly as strict as it
 * was, and a session with no organisation still cannot open it.
 */
export default async function OrganisationsLayout({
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
