"use client";

/**
 * Client shell.
 *
 * Only the navigation highlighting needs to know the current URL, and that
 * requires usePathname(), which is a client hook. Splitting here keeps the
 * data-fetching pages as Server Components while the sidebar stays reactive.
 */

import { useState } from "react";
import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { NavLink } from "@/components/ui";
import { OrganisationSwitcher } from "@/components/organisation-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { MobileNav } from "@/components/console/mobile-nav";
import { collapsedByDefault } from "@/lib/console/nav";

/**
 * A group of navigation items.
 *
 * The console had about twenty-five items in a fixed 240px panel, so the
 * last group was always sliced by the bottom of the screen and the reader
 * could not tell a clipped row from a broken one. The fix is not a taller
 * panel — it is fewer visible rows. The groups an operator uses every day
 * are open; the ones they visit occasionally start closed.
 */
function NavGroup({
  group,
  items,
}: {
  group: string;
  items: Array<{ path: string; label: string }>;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(!collapsedByDefault(group));

  const active = items.some(
    (item) =>
      item.path === "/dashboard"
        ? pathname === "/dashboard"
        : pathname === item.path || pathname.startsWith(`${item.path}/`),
  );

  // A group that holds the current page is always open, whatever the
  // operator last closed.
  const visible = open || active;

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={visible}
        className="flex w-full items-center justify-between rounded-panel px-3 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-600 transition-colors hover:text-zinc-400"
      >
        <span>{group}</span>
        <svg
          viewBox="0 0 12 12"
          width="10"
          height="10"
          aria-hidden
          className={`transition-transform ${visible ? "rotate-90" : ""}`}
        >
          <path
            d="M4 2.5 8 6l-4 3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {visible ? (
        <div className="space-y-0.5">
          {items.map((item) => (
            <NavLink
              key={item.path}
              href={item.path}
              active={
                item.path === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname === item.path ||
                    pathname.startsWith(`${item.path}/`)
              }
            >
              {item.label}
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}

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
  const groups = navFor(role);

  return (
    // The console paints its own surface. The document is bone, because the
    // marketing site and the customer portal are light, and a translucent
    // panel over cream is a muddy mid-grey with light text on it.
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
            block off the panel.

            THE FADE AT THE BOTTOM
            ----------------------
            The navigation is taller than a laptop screen, so it scrolls.
            Without an edge, the last item is sliced in half by the bottom
            of the panel and the reader cannot tell a clipped row from a
            broken one. The mask fades the last few pixels into the panel,
            so a half-visible row reads as "there is more below" — which
            is exactly what it means.

            It is a mask rather than a gradient overlay because a gradient
            would sit ON TOP of the text and wash it out; a mask removes
            the pixels instead. */}
        <nav
          aria-label="Console navigation"
          className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-4 [mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]"
        >
          {groups.map((g) => (
            <NavGroup key={g.group} group={g.group} items={g.items} />
          ))}
          {/* Room to scroll past the last item, so it can clear the fade
              instead of sitting under it forever. */}
          <div className="h-6" aria-hidden />
        </nav>

        <div className="border-t border-zinc-800 px-4 py-3">
          <div className="truncate text-[13px] text-zinc-300">{fullName}</div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-[11px] capitalize text-zinc-500">{role}</span>
            <div className="flex items-center gap-3">
              <ThemeToggle />
              <form action="/api/auth/logout" method="post">
                <button className="text-[12px] text-zinc-500 hover:text-rose-500">
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/*
          THE MOBILE HEADER.

          There is no `backdrop-blur` here, and that is deliberate.

          A `backdrop-filter` creates a containing block for fixed-position
          descendants — that is what the filter specification says, and it
          is what Chromium does. The navigation drawer is a fixed overlay,
          and it is rendered inside this header. So the header became the
          drawer's containing block, the drawer was sized to the HEADER
          instead of to the viewport, and the mobile menu opened as a
          62-pixel sliver at the top of the screen with the links cut off
          after the first few.

          The blur was doing nothing anyway: the header is an opaque
          surface, so there is nothing behind it to blur. It is gone, and
          the drawer is also rendered in a portal, so no future ancestor
          can trap it.
        */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950 px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3 lg:hidden">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <MobileNav
              groups={groups.map((g) => ({ group: g.group, items: g.items }))}
              tenantName={tenantName}
            />
            <div className="min-w-0">
              <OrganisationSwitcher
                currentName={tenantName}
                currentRole={role}
              />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="text-[11px] capitalize text-zinc-500">{role}</span>
            <ThemeToggle />
          </div>
        </header>
        <main className="px-4 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:px-5 sm:pt-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
