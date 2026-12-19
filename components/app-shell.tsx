"use client";

/**
 * Tenvik operator workspace shell.
 *
 * Navigation is sourced from the role-filtered route registry. The shell
 * owns only framing and navigation; page data remains in Server Components.
 *
 * THE ORGANISATION IS IN THE TOP BAR
 *
 * The organisation name and the switcher used to sit in a box at the top of
 * the sidebar, under a "tenvik / ISP operations" label. The question "am I
 * in the right organisation?" comes up on every page, so the switcher is in
 * the top bar now, where it is visible from everywhere and one click away.
 *
 * THE THEME IS NOT FORCED HERE
 *
 * The shell used to carry the `dark` class, which pinned the console to the
 * dark palette and made the light/dark toggle do nothing inside it. The
 * palette tokens follow the class on the document element, so the shell
 * leaves that decision to the toggle.
 */

import { useEffect } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { NavLink } from "@/components/ui";
import { OrganisationSwitcher } from "@/components/organisation-switcher";
import { MobileNav } from "@/components/console/mobile-nav";
import { ThemeToggle } from "@/components/theme-toggle";

export function AppShell({
  children,
  role,
  tenantName,
  fullName,
  unreadMessages = 0,
}: {
  children: React.ReactNode;
  role: StaffRole;
  tenantName: string;
  fullName: string;
  unreadMessages?: number;
}) {
  const groups = navFor(role);
  const pathname = usePathname();
  const current = groups.flatMap((group) => group.items).find((item) =>
    item.path === "/dashboard"
      ? pathname === "/dashboard"
      : pathname === item.path || pathname.startsWith(`${item.path}/`),
  );


  // The operator workspace has one stable browser identity. Next.js can
  // reconcile page metadata during client navigation, so pin both the title
  // and favicon links for the lifetime of this authenticated shell.
  // Sign-in routes sit outside AppShell and retain their own metadata.
  useEffect(() => {
    const title = "Tenvik";
    const icons: Array<[string, string]> = [
      ['link[rel~="icon"]', "/favicon.ico"],
      ['link[rel="apple-touch-icon"]', "/apple-touch-icon.png"],
    ];

    const enforceBrand = () => {
      if (document.title !== title) document.title = title;
      for (const [selector, href] of icons) {
        document.head.querySelectorAll<HTMLLinkElement>(selector).forEach((link) => {
          if (link.getAttribute("href") !== href) link.setAttribute("href", href);
        });
      }
    };

    enforceBrand();
    const observer = new MutationObserver(enforceBrand);
    observer.observe(document.head, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "rel"],
    });

    return () => observer.disconnect();
  }, []);



  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 lg:flex">
      <aside className="sticky top-0 z-40 isolate hidden h-screen w-[224px] shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 lg:flex">
        <div className="flex h-[58px] shrink-0 items-center gap-2.5 border-b border-zinc-800/80 px-4">
          <Image src="/apple-touch-icon.png" alt="" width={30} height={30} priority className="h-[30px] w-[30px] rounded-[8px] object-cover" />
          <div className="min-w-0">
            <div className="font-display text-[16px] font-semibold tracking-[-0.045em] text-zinc-100">Tenvik</div>
            <div className="mt-0.5 text-[9px] font-medium text-zinc-500">Operator workspace</div>
          </div>
        </div>

        <nav aria-label="Console navigation" className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-3 pt-2">
          <div className="space-y-0.5">
            {groups.flatMap((group) => group.items).map((item) => {
              const active =
                item.path === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname === item.path || pathname.startsWith(`${item.path}/`);
              return (
                <NavLink key={item.path} href={item.path} active={active}>
                  <span className="flex min-h-[32px] items-center justify-between gap-2 px-1 text-[12.5px] leading-tight">
                    <span className="truncate">{item.label}</span>
                    {item.path === "/dashboard/messages" && unreadMessages > 0 ? (
                      <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                        {unreadMessages}
                      </span>
                    ) : null}
                  </span>
                </NavLink>
              );
            })}
          </div>
        </nav>

        <div className="border-t border-zinc-800/80 bg-zinc-950/80 px-3 py-3">
          <div className="flex items-center gap-3">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-300">
              {fullName.trim().charAt(0).toUpperCase() || "T"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-zinc-100">{fullName}</div>
              <div className="mt-0.5 text-[10px] capitalize text-zinc-500">{role}</div>
            </div>
            <form action="/api/auth/logout" method="post">
              <button type="submit" className="rounded-md border border-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-400 transition hover:border-rose-400/30 hover:text-rose-400">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex min-h-[68px] items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950/95 px-4 pt-[calc(.75rem+env(safe-area-inset-top,0px))] pb-3 backdrop-blur-xl sm:px-6 lg:px-9">
          <div className="flex min-w-0 items-center gap-3">
            <div className="lg:hidden">
              <MobileNav groups={groups.map((group) => ({ group: group.group, items: group.items }))} tenantName={tenantName} />
            </div>

            {/*
              The organisation, and the way to change it. This is the
              control an operator uses most after the navigation itself.
            */}
            <div className="min-w-0 max-w-[280px]">
              <OrganisationSwitcher currentName={tenantName} currentRole={role} />
            </div>

            <div className="hidden h-7 w-px shrink-0 bg-zinc-800 sm:block" />
            <div className="hidden min-w-0 sm:block">
              <div className="text-[10px] uppercase tracking-[.15em] text-zinc-500">Page</div>
              <div className="mt-0.5 truncate text-[13px] font-medium text-zinc-200">{current?.label ?? "Workspace"}</div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <span className="hidden rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[10px] capitalize text-zinc-400 sm:inline-flex">{role} access</span>
            <div className="grid h-8 w-8 place-items-center rounded-full bg-emerald-400/10 text-xs font-semibold text-emerald-400">
              {fullName.trim().charAt(0).toUpperCase() || "T"}
            </div>
          </div>
        </header>

        <main className="relative min-h-[calc(100vh-68px)] overflow-x-clip px-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] pt-6 sm:px-6 lg:px-9 lg:pt-8">
          <div aria-hidden className="pointer-events-none absolute -right-48 -top-48 h-[520px] w-[520px] rounded-full bg-emerald-500/[.05] blur-[110px]" />
          <div className="relative mx-auto w-full max-w-[1680px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
