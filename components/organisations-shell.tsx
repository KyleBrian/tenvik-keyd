import Link from "next/link";

/**
 * The shell for the platform area.
 *
 * ITS OWN SHELL, ON PURPOSE
 *
 * The console is scoped to one organisation: its sidebar is the
 * organisation's navigation, its header is the organisation's name, and
 * every page in it is tenant-scoped data. The platform area is about
 * the PERSON — which organisations they are in, what their account
 * says, whether they have joined anything yet — and none of that is
 * tenant-scoped.
 *
 * So it does not borrow the console's shell. It has its own header, its
 * own navigation and its own measure, and the console link appears only
 * when there is somewhere to go.
 *
 * THE LINK OUT
 *
 * "Your organisations" is in the console's switcher, so a person who
 * is in two ISPs can reach this page from inside either one. The
 * switcher is no longer the only way to see your organisations — it is
 * one of two, and this is the other.
 */
export function OrganisationsShell({
  fullName,
  email,
  hasOrganisation,
  children,
}: {
  fullName: string;
  email: string;
  /** Whether the person is currently inside an organisation. */
  hasOrganisation: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 bg-zinc-900">
        <div className="mx-auto flex h-14 max-w-site items-center justify-between gap-4 px-5">
          <div className="flex min-w-0 items-center gap-5">
            <Link
              href="/organisations"
              className="flex shrink-0 items-center gap-2 text-[15px] font-semibold tracking-tight text-zinc-50"
            >
              <span
                aria-hidden
                className="grid h-6 w-6 place-items-center rounded-[7px] bg-emerald-500 text-[11px] font-bold text-white"
              >
                T
              </span>
              Tenvik
            </Link>

            <nav className="flex items-center gap-1 text-[13.5px]">
              <Link
                href="/organisations"
                className="rounded-lg px-3 py-1.5 text-zinc-400 transition-colors hover:bg-zinc-800/60 hover:text-zinc-100"
              >
                Organisations
              </Link>
              <Link
                href="/account"
                className="rounded-lg px-3 py-1.5 text-zinc-400 transition-colors hover:bg-zinc-800/60 hover:text-zinc-100"
              >
                Account
              </Link>
              {hasOrganisation ? (
                <Link
                  href="/dashboard"
                  className="rounded-lg px-3 py-1.5 text-zinc-400 transition-colors hover:bg-zinc-800/60 hover:text-zinc-100"
                >
                  Console
                </Link>
              ) : null}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden text-right sm:block">
              <div className="truncate text-[13px] font-medium text-zinc-200">
                {fullName}
              </div>
              <div className="truncate text-[11.5px] text-zinc-500">{email}</div>
            </div>
            <form action="/api/auth/logout" method="post">
              <button
                type="submit"
                className="rounded-lg border border-zinc-800 px-3 py-1.5 text-[12.5px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-site px-5 py-10">{children}</main>
    </div>
  );
}
