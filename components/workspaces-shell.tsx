import Link from "next/link";

export function WorkspacesShell({
  fullName,
  email,
  hasWorkspace,
  children,
}: {
  fullName: string;
  email: string;
  hasWorkspace: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-zinc-950 font-sans text-zinc-100">
      <header className="bg-zinc-950">
        <div className="mx-auto flex h-12 max-w-site items-center justify-between gap-4 px-5">
          <nav aria-label="Account navigation" className="flex items-center gap-1 text-[13px]">
            <Link href="/workspaces" className="rounded-lg px-3 py-2 font-medium text-zinc-100 transition hover:bg-zinc-900">Workspaces</Link>
            <Link href="/account" className="rounded-lg px-3 py-2 text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100">Account</Link>
            {hasWorkspace ? <Link href="/dashboard" className="rounded-lg px-3 py-2 text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100">Console</Link> : null}
          </nav>
          <div className="flex min-w-0 items-center gap-3">
            <div className="hidden min-w-0 text-right sm:block">
              <div className="truncate text-[12px] font-medium text-zinc-200">{fullName}</div>
              <div className="truncate text-[10.5px] text-zinc-500">{email}</div>
            </div>
            <form action="/api/auth/logout" method="post">
              <button type="submit" className="rounded-lg px-3 py-1.5 text-[12px] text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-site px-5 py-8">{children}</main>
    </div>
  );
}
