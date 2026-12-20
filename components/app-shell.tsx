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

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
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
  const [profileOpen, setProfileOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const nameParts = fullName.trim().split(/\s+/).filter(Boolean);
  const initials = (nameParts.length > 1
    ? `${nameParts[0]?.[0] ?? ""}${nameParts[nameParts.length - 1]?.[0] ?? ""}`
    : (nameParts[0] ?? "T").slice(0, 2)
  ).toUpperCase();
  const pathname = usePathname();
  const current = groups.flatMap((group) => group.items).find((item) =>
    item.path === "/dashboard"
      ? pathname === "/dashboard"
      : pathname === item.path || pathname.startsWith(`${item.path}/`),
  );


  useEffect(() => {
    if (!profileOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node)) setProfileOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [profileOpen]);

  useEffect(() => {
    setProfileOpen(false);
  }, [pathname]);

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

      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex min-h-[56px] items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950/95 px-4 pt-[calc(.5rem+env(safe-area-inset-top,0px))] pb-2 backdrop-blur-xl sm:px-6 lg:px-9">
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
            <div ref={profileMenuRef} className="relative">
              <button
                type="button"
                aria-label={\`Open profile menu for \${fullName}\`}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((open) => !open)}
                className="group relative grid h-8 w-8 place-items-center rounded-full border border-zinc-700/90 bg-zinc-900 text-[11px] font-semibold tracking-[-0.02em] text-zinc-100 shadow-sm transition hover:border-zinc-500 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
              >
                {initials}
                <span aria-label="Online" title="Online" className="absolute -bottom-0.5 -right-0.5 h-[10px] w-[10px] rounded-full border-2 border-zinc-950 bg-emerald-400 shadow-[0_0_0_1px_rgba(52,211,153,.18)]" />
              </button>
              {profileOpen ? (
                <div role="menu" aria-label="Profile menu" className="absolute right-0 top-full z-50 mt-2 w-[232px] overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-[0_16px_48px_rgba(0,0,0,.48)] ring-1 ring-white/[0.03]">
                  <div className="border-b border-zinc-800/90 px-3.5 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-100">{initials}</div>
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-semibold text-zinc-100">{fullName}</div>
                        <div className="mt-0.5 truncate text-[10px] capitalize text-zinc-500">{role}</div>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center gap-2 text-[10px] font-medium text-emerald-400">
                      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Online
                    </div>
                  </div>
                  <div className="p-1.5">
                    <Link href="/dashboard/settings" role="menuitem" onClick={() => setProfileOpen(false)} className="flex items-center rounded-lg px-2.5 py-2 text-[12px] text-zinc-300 transition hover:bg-zinc-900 hover:text-zinc-50">
                      Account settings
                    </Link>
                    <form action="/api/auth/logout" method="post">
                      <button role="menuitem" type="submit" className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-[12px] text-zinc-400 transition hover:bg-rose-500/[0.08] hover:text-rose-400">
                        Sign out
                      </button>
                    </form>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="relative min-h-[calc(100vh-56px)] overflow-x-clip px-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] pt-6 sm:px-6 lg:px-9 lg:pt-8">
          <div aria-hidden className="pointer-events-none absolute -right-48 -top-48 h-[520px] w-[520px] rounded-full bg-emerald-500/[.05] blur-[110px]" />
          <div className="relative mx-auto w-full max-w-[1680px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
