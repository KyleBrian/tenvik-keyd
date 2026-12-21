import Link from "next/link";
import { TenvikMark } from "@/components/site";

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
    <div className="min-h-screen bg-site-ground font-sans text-site-ink">
      <header className="sticky top-0 z-40 border-b border-site-hair bg-site-ground/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[68px] max-w-site items-center justify-between gap-4 px-gutter">
          <Link href="/workspaces" aria-label="Tenvik workspaces" className="flex shrink-0 items-center gap-3">
            <TenvikMark className="h-9 w-9 rounded-[10px]" />
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-site-ink">Tenvik</span>
          </Link>

          <nav aria-label="Account navigation" className="flex items-center gap-1">
            <Link href="/workspaces" aria-current="page" className="rounded-lg bg-site-panel px-3 py-2 text-[12.5px] font-medium text-site-ink">
              Workspaces
            </Link>
            <Link href="/account" className="rounded-lg px-3 py-2 text-[12.5px] text-site-muted transition hover:bg-site-panel hover:text-site-ink">
              Account
            </Link>
            {hasWorkspace ? (
              <Link href="/dashboard" className="rounded-lg px-3 py-2 text-[12.5px] text-site-muted transition hover:bg-site-panel hover:text-site-ink">
                Console
              </Link>
            ) : null}
          </nav>

          <div className="flex min-w-0 items-center gap-3">
            <div className="hidden min-w-0 text-right md:block">
              <p className="max-w-[180px] truncate text-[12px] font-medium text-site-ink">{fullName}</p>
              <p className="max-w-[180px] truncate text-[10.5px] text-site-faint">{email}</p>
            </div>
            <form action="/api/auth/logout" method="post">
              <button type="submit" className="rounded-lg border border-site-hair px-3 py-2 text-[12px] text-site-muted transition hover:border-site-rule hover:text-site-ink">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-site px-gutter py-8 md:py-12">{children}</main>
    </div>
  );
}
