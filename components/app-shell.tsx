"use client";

/**
 * Client shell.
 *
 * Only the navigation highlighting needs to know the current URL, and that
 * requires usePathname(), which is a client hook. Splitting here keeps the
 * data-fetching pages as Server Components while the sidebar stays reactive.
 */

import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { NavLink } from "@/components/ui";
import { OrganisationSwitcher } from "@/components/organisation-switcher";
import { ThemeToggle } from "@/components/theme-toggle";

export function AppShell({
  children,
  role,
  tenantName,
  fullName,
}: {
  children: React.ReactNode;
  role: StaffRole;
  tenantName: string;
  fullName: string;
}) {
  const pathname = usePathname();
  const groups = navFor(role);

  return (
    // The console is dark, and it says so HERE rather than relying on the
    // document background. The document is bone, because the marketing site
    // and the customer portal are light. When this shell did not paint its
    // own surface, the console's dark cards were composited onto the bone
    // page — a translucent `zinc-900` over cream — and the result was a
    // muddy mid-grey panel with light text on it. Unreadable.
    //
    // `text-zinc-200` is the inherited default, so anything inside the
    // console that does not set its own colour is still readable.
    <div className="flex min-h-screen bg-zinc-950 text-zinc-200">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 lg:flex">
        <div className="border-b border-zinc-800 px-4 py-4">
          {/* The switcher replaces the static tenant name. A person who
              runs two organisations needs the CURRENT one named, and needs
              a way to change it without signing out.

              It is not wrapped in a Link: the switcher contains a button,
              and a button inside an anchor is invalid HTML that behaves
              differently depending on the browser. The dashboard is
              already in the navigation below. */}
          <OrganisationSwitcher
            currentName={tenantName}
            currentRole={role}
          />
        </div>

        {/* `min-h-0` is what lets this scroll. A flex child keeps its
            content's height by default, so without it the navigation
            grew past the bottom of the screen and pushed the sign-out
            block off the panel. */}
        <nav className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4">
          {groups.map((g) => (
            <div key={g.group}>
              {/* The group label is set in the monospaced face, small and
                  tracked out, the same way the marketing site labels its
                  sections. It is the reader's only clue about where they
                  are in the console, so it is made to look like a label
                  rather than a heading. */}
              <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
                {g.group}
              </div>
              <div className="space-y-0.5">
                {g.items.map((item) => (
                  <NavLink
                    key={item.path}
                    href={item.path}
                    active={
                      item.path === "/dashboard"
                        ? pathname === "/dashboard"
                        : pathname.startsWith(item.path)
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-zinc-800 px-4 py-3">
          <div className="truncate text-xs text-zinc-300">{fullName}</div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-[11px] capitalize text-zinc-500">{role}</span>
            <div className="flex items-center gap-3">
              <ThemeToggle />
              <form action="/api/auth/logout" method="post">
                <button className="text-[11px] text-zinc-500 hover:text-rose-400">
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950/90 px-5 py-3 backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1">
            <OrganisationSwitcher
              currentName={tenantName}
              currentRole={role}
            />
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="text-[11px] capitalize text-zinc-500">{role}</span>
            <ThemeToggle />
          </div>
        </header>
        <main className="px-5 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
