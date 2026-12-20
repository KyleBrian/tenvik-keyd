"use client";

/**
 * Tenvik operator workspace shell.
 *
 * Navigation is sourced from the role-filtered route registry. The shell
 * owns only framing and navigation; page data remains in Server Components.
 *
 * WORKSPACE IDENTITY LIVES ABOVE THE SIDEBAR NAVIGATION
 *
 * The workspace panel spans the sidebar width; the top bar stays focused
 * on search and personal controls.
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
import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { MobileNav } from "@/components/console/mobile-nav";
import { NavIcon } from "@/components/console/nav-icon";
import { ThemeToggle } from "@/components/theme-toggle";
import { WorkspaceSearch } from "@/components/console/workspace-search";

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
  const activeGroup = groups.find((group) => group.items.some((item) => item.path === "/dashboard" ? pathname === item.path : pathname === item.path || pathname.startsWith(`${item.path}/`)))?.group ?? "Overview";
  const [openGroups, setOpenGroups] = useState<string[]>([activeGroup]);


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
    setOpenGroups((current) => {
      const next = activeGroup === "Overview" ? current : current.filter((name) => name !== "Overview");
      return next.includes(activeGroup) ? next : [...next, activeGroup];
    });
  }, [pathname, activeGroup]);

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
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-40 flex h-12 w-full items-center gap-3 bg-zinc-950 px-3 sm:px-5 lg:px-6">
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex h-9 w-9 items-center lg:hidden">
            <MobileNav groups={groups.map((group) => ({ group: group.group, items: group.items }))} />
          </div>
          <div className="min-w-0 max-w-[min(38vw,300px)] sm:max-w-[300px]">
            <WorkspaceSwitcher currentName={tenantName} variant="navbar" />
          </div>
        </div>

        <div className="flex min-w-0 flex-1 justify-center px-1 sm:px-4">
          <WorkspaceSearch />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/dashboard/work-orders#raise-work-order"
            aria-label="Create a work order"
            title="Create a work order"
            className="grid h-8 w-8 place-items-center rounded-md text-zinc-400 transition hover:bg-zinc-900 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          >
            <svg aria-hidden viewBox="0 0 20 20" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 3.25v13.5M3.25 10h13.5" />
              <path d="M5 2.75h7.5l3 3v11.5H5z" opacity=".55" />
            </svg>
          </Link>
          <ThemeToggle />
          <div ref={profileMenuRef} className="relative">
            <button
              type="button"
              aria-label={"Open profile menu for " + fullName}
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

      <div className="min-h-[calc(100vh-48px)] lg:flex">
        <aside className="sticky top-12 z-30 hidden h-[calc(100vh-48px)] w-[248px] shrink-0 flex-col border-r border-zinc-800/70 bg-zinc-950 lg:flex">
          <nav aria-label="Console navigation" className="scrollbar-none min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
            <div className="space-y-2">
              {groups.map((group) => {
                const expanded = openGroups.includes(group.group);
                const groupActive = group.items.some((item) => pathname === item.path || pathname.startsWith(`${item.path}/`));
                const panelId = `nav-group-${group.group.toLowerCase()}`;
                return (
                  <section key={group.group}>
                    <button type="button" aria-expanded={expanded} aria-controls={panelId}
                      onClick={() => setOpenGroups((current) => expanded ? current.filter((name) => name !== group.group) : [...current, group.group])}
                      className={`flex min-h-10 w-full items-center justify-between rounded-md px-3 text-left text-[13px] font-semibold tracking-[.01em] transition-colors ${groupActive ? "text-zinc-100" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"}`}>
                      <span>{group.group}</span>
                      <svg aria-hidden viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m5 7.5 5 5 5-5" /></svg>
                    </button>
                    {expanded ? <div id={panelId} className="mt-1 space-y-0.5 pb-1">
                      {group.items.map((item) => {
                        const active = item.path === "/dashboard" ? pathname === "/dashboard" : pathname === item.path || pathname.startsWith(`${item.path}/`);
                        return <Link key={item.path} href={item.path} aria-current={active ? "page" : undefined}
                          className={`flex min-h-9 items-center justify-between gap-2 rounded-md border-l-2 px-3 text-[14px] leading-5 tracking-[-0.005em] transition-colors ${active ? "border-emerald-400 bg-emerald-400/[0.08] font-semibold text-emerald-300" : "border-transparent text-zinc-400 hover:bg-zinc-900/70 hover:text-zinc-100"}`}>
                          <span className="flex min-w-0 items-center gap-2.5"><NavIcon path={item.path} className="h-[17px] w-[17px] shrink-0 opacity-85" /><span className="truncate">{item.label}</span></span>
                          {item.path === "/dashboard/messages" && unreadMessages > 0 ? <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">{unreadMessages}</span> : null}
                        </Link>;
                      })}
                    </div> : null}
                  </section>
                );
              })}
            </div>
          </nav>
        </aside>

        <div className="min-w-0 flex-1">
          <main className="relative min-h-[calc(100vh-48px)] overflow-x-clip px-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] pt-5 sm:px-6 lg:px-9 lg:pt-7">
            <div aria-hidden className="pointer-events-none absolute -right-48 -top-48 h-[520px] w-[520px] rounded-full bg-emerald-500/[.05] blur-[110px]" />
            <div className="relative mx-auto w-full max-w-[1680px]">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
