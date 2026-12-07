"use client";

/**
 * Tenvik operator workspace shell.
 *
 * Navigation is sourced from the role-filtered route registry. The shell
 * owns only framing and navigation; page data remains in Server Components.
 */

import { useState } from "react";
import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { NavLink } from "@/components/ui";
import { OrganisationSwitcher } from "@/components/organisation-switcher";
import { MobileNav } from "@/components/console/mobile-nav";
import { collapsedByDefault } from "@/lib/console/nav";

function NavGroup({
  group,
  items,
}: {
  group: string;
  items: Array<{ path: string; label: string }>;
}) {
  const pathname = usePathname();
  const active = items.some((item) =>
    item.path === "/dashboard"
      ? pathname === "/dashboard"
      : pathname === item.path || pathname.startsWith(`${item.path}/`),
  );
  const [open, setOpen] = useState(!collapsedByDefault(group));
  const visible = open || active;

  return (
    <section className="space-y-1">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={visible}
        className="group flex w-full items-center justify-between px-3 pb-2 pt-3 text-[10px] font-semibold uppercase tracking-[0.19em] text-[#77877f] transition hover:text-[#c4d2ca]"
      >
        <span>{group}</span>
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden className={`transition-transform ${visible ? "rotate-90" : ""}`}>
          <path d="M4 2.5 8 6l-4 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {visible && (
        <div className="space-y-1">
          {items.map((item) => (
            <NavLink
              key={item.path}
              href={item.path}
              active={
                item.path === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname === item.path || pathname.startsWith(`${item.path}/`)
              }
            >
              {item.label}
            </NavLink>
          ))}
        </div>
      )}
    </section>
  );
}

function BrandMark() {
  return (
    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-[#b7f36b] text-[#102017] shadow-[0_8px_24px_rgba(183,243,107,.14)]">
      <svg viewBox="0 0 28 28" width="25" height="25" fill="none" aria-hidden>
        <path d="M5 21V7h4.2l4.8 7.1L18.8 7H23v14h-4V13l-5 7-5-7v8H5Z" fill="currentColor" />
      </svg>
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
  const pathname = usePathname();
  const current = groups.flatMap((group) => group.items).find((item) =>
    item.path === "/dashboard"
      ? pathname === "/dashboard"
      : pathname === item.path || pathname.startsWith(`${item.path}/`),
  );

  return (
    <div className="dark min-h-screen bg-[#0b1110] text-[#edf4ee] [color-scheme:dark] lg:flex">
      <aside className="sticky top-0 hidden h-screen w-[264px] shrink-0 flex-col border-r border-white/[.075] bg-[#101816] lg:flex">
        <div className="px-5 pb-5 pt-6">
          <div className="flex items-center gap-3">
            <BrandMark />
            <div className="min-w-0">
              <div className="text-[17px] font-semibold tracking-[.025em] text-[#f0f5f0]">tenvik</div>
              <div className="mt-0.5 text-[9px] font-semibold uppercase tracking-[.23em] text-[#7f9187]">ISP operations</div>
            </div>
          </div>
        </div>

        <div className="mx-4 rounded-xl border border-white/[.09] bg-white/[.035] px-3 py-3">
          <div className="mb-1 text-[9px] font-semibold uppercase tracking-[.18em] text-[#73847a]">Workspace</div>
          <OrganisationSwitcher currentName={tenantName} currentRole={role} />
        </div>

        <nav aria-label="Console navigation" className="console-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-5 pt-5">
          {groups.map((group) => (
            <NavGroup key={group.group} group={group.group} items={group.items} />
          ))}
        </nav>

        <div className="border-t border-white/[.08] p-4">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#b7f36b]/20 bg-[#b7f36b]/10 text-xs font-semibold text-[#c9f69a]">
              {fullName.trim().charAt(0).toUpperCase() || "T"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-[#e4ece6]">{fullName}</div>
              <div className="mt-0.5 text-[10px] capitalize text-[#7f9086]">{role}</div>
            </div>
            <form action="/api/auth/logout" method="post">
              <button type="submit" className="rounded-lg border border-white/[.09] px-2.5 py-2 text-[10px] text-[#8d9b92] transition hover:border-rose-400/30 hover:text-rose-300">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex min-h-[68px] items-center justify-between gap-4 border-b border-white/[.075] bg-[#0b1110]/95 px-4 pt-[calc(.75rem+env(safe-area-inset-top,0px))] pb-3 backdrop-blur-xl sm:px-6 lg:px-9">
          <div className="flex min-w-0 items-center gap-3">
            <div className="lg:hidden">
              <MobileNav groups={groups.map((group) => ({ group: group.group, items: group.items }))} tenantName={tenantName} />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] text-[#718178]">{tenantName}</div>
              <div className="mt-0.5 truncate text-[13px] font-medium text-[#dfe8e1]">{current?.label ?? "Workspace"}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden rounded-full border border-white/[.09] bg-white/[.025] px-3 py-1.5 text-[10px] capitalize text-[#9aa99f] sm:inline-flex">{role} access</span>
            <div className="hidden h-7 w-px bg-white/10 sm:block" />
            <div className="hidden text-right sm:block">
              <div className="text-[10px] uppercase tracking-[.15em] text-[#718178]">Tenvik workspace</div>
              <div className="text-[11px] text-[#c4d0c8]">Operations</div>
            </div>
            <div className="grid h-8 w-8 place-items-center rounded-full bg-[#b7f36b]/10 text-xs font-semibold text-[#c9f69a] sm:hidden">
              {fullName.trim().charAt(0).toUpperCase() || "T"}
            </div>
          </div>
        </header>

        <main className="relative min-h-[calc(100vh-68px)] overflow-x-clip px-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] pt-6 sm:px-6 lg:px-9 lg:pt-8">
          <div aria-hidden className="pointer-events-none absolute -right-48 -top-48 h-[520px] w-[520px] rounded-full bg-[#8bdc5c]/[.045] blur-[110px]" />
          <div className="relative mx-auto w-full max-w-[1680px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
