import { requireIdentity } from "@/lib/auth";
import { WorkspacesShell } from "@/components/workspaces-shell";

/**
 * The platform area's shell.
 *
 * requireIdentity() — not requireStaff(). A person who has signed up
 * and has not joined an workspace yet has a valid session and no
 * workspace in it, and this is where they create one. Requiring an
 * workspace here would lock the people the platform most needs to
 * help out of the very page that helps them.
 *
 * The console is a different matter: it stays exactly as strict as it
 * was, and a session with no workspace still cannot open it.
 */
export default async function WorkspacesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireIdentity();

  return (
    <WorkspacesShell
      fullName={session.fullName}
      email={session.email}
      hasWorkspace={session.tenantId !== null}
    >
      {children}
    </WorkspacesShell>
  );
}
