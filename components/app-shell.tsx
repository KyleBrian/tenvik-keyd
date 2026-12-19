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

import { useEffect, useId, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { NavLink } from "@/components/ui";
import { OrganisationSwitcher } from "@/components/organisation-switcher";
import { MobileNav } from "@/components/console/mobile-nav";
import { ThemeToggle } from "@/components/theme-toggle";

function GroupGlyph({ group }: { group: string }) {
  const paths: Record<string, React.ReactNode> = {
    Overview: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.2" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.2" /></>,
    Users: <><circle cx="9" cy="8" r="3" /><path d="M3.5 20c.5-3.4 2.4-5.2 5.5-5.2s5 1.8 5.5 5.2" /><path d="M16 5.5a3 3 0 0 1 0 5.8M17 14.8c2 .5 3.2 2.2 3.5 4.7" /></>,
    Billing: <><path d="M6 3.5h12v17l-3-1.8-3 1.8-3-1.8-3 1.8v-17Z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
    Network: <><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 16.5h.01M10 16.5h.01M8 9.5a5.5 5.5 0 0 1 8 0M5.5 6.5a9.5 9.5 0 0 1 13 0" /></>,
    Support: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 15.5 15.5 8.5M8.5 8.5l7 7" /></>,
    System: <><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="2" fill="currentColor" stroke="none" /><circle cx="15" cy="17" r="2" fill="currentColor" stroke="none" /></>,
  };
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 opacity-80">
      {paths[group] ?? <circle cx="12" cy="12" r="8" />}
    </svg>
  );
}

function NavGroup({
  group,
  items,
  unreadMessages = 0,
  open,
  onToggle,
}: {
  group: string;
  items: Array<{ path: string; label: string }>;
  unreadMessages?: number;
  open: boolean;
  onToggle: () => void;
}) {
  const pathname = usePathname();
  const visible = open;
  const panelId = useId();

  return (
    <section className="group/nav relative space-y-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={visible}
        aria-controls={panelId}
        className={`group flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-[12px] font-semibold tracking-[-0.01em] transition-colors ${visible ? "text-zinc-200" : "text-zinc-500 hover:bg-zinc-900/70 hover:text-zinc-300"}`}
      >
        <GroupGlyph group={group} />
        <span className="flex-1 font-display text-[13px] tracking-[-0.025em]">{group}</span>
        <span className="text-[10px] font-medium tabular-nums text-zinc-600">{items.length}</span>
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden className={`transition-transform duration-200 ${visible ? "rotate-180" : ""}`}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <div
        id={panelId}
        hidden={!visible}
        className="ml-2 mt-1 max-h-[min(52vh,28rem)] overflow-y-auto overscroll-contain rounded-lg border border-zinc-800 bg-zinc-900/95 p-2 shadow-inner"
      >
          <div className="space-y-0.5">
            {items.map((item) => {
              const itemActive =
                item.path === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname === item.path || pathname.startsWith(`${item.path}/`);
              return (
                <NavLink key={item.path} href={item.path} active={itemActive}>
                  <span className="flex min-h-8 items-center justify-between gap-2">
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
      </div>
    </section>
  );
}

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
  const activeGroup = groups.find((group) =>
    group.items.some((item) =>
      item.path === "/dashboard"
        ? pathname === "/dashboard"
        : pathname === item.path || pathname.startsWith(`${item.path}/`),
    ),
  )?.group ?? null;
  const [expandedGroup, setExpandedGroup] = useState<string | null>(activeGroup);
  

  useEffect(() => {
    setExpandedGroup(activeGroup);
  }, [activeGroup]);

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

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpandedGroup(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 lg:flex">
      <aside className="sticky top-0 z-40 isolate hidden h-screen w-[256px] shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 lg:flex">
        <div className="flex h-[64px] shrink-0 items-center gap-3 border-b border-zinc-800/80 px-5">
          <Image src="/apple-touch-icon.png" alt="" width={34} height={34} priority className="h-[34px] w-[34px] rounded-[9px] object-cover" />
          <div className="min-w-0">
            <div className="font-display text-[17px] font-semibold tracking-[-0.045em] text-zinc-100">Tenvik</div>
            <div className="mt-0.5 text-[10px] font-medium text-zinc-500">Operator workspace</div>
          </div>
        </div>

        <nav aria-label="Console navigation" className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3 pt-3">
          {groups.map((group) => {
            if (group.group === "Billing") {
              const item = group.items[0];
              const active = pathname === item.path || pathname.startsWith(`${item.path}/`);
              return (
                <NavLink key={group.group} href={item.path} active={active}>
                  <span className="flex min-h-8 items-center gap-2.5">
                    <GroupGlyph group="Billing" />
                    <span>Billing</span>
                  </span>
                </NavLink>
              );
            }
            return (
              <NavGroup key={group.group} group={group.group} items={group.items} unreadMessages={unreadMessages} open={expandedGroup === group.group} onToggle={() => setExpandedGroup((current) => current === group.group ? null : group.group)} />
            );
          })}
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
