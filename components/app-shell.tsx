"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { NavLink } from "@/components/ui";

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
    <div className="min-h-screen bg-[#101516] text-zinc-100">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-white/10 bg-[#151b1c] lg:flex">
        <div className="border-b border-white/10 px-6 py-5">
          <Link href="/dashboard" className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-400 text-sm font-bold text-[#10201b] shadow-[0_0_24px_rgba(69,172,135,0.22)]">
              T
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold tracking-tight text-white">
                {tenantName}
              </span>
              <span className="mt-0.5 block text-[11px] text-zinc-500">ISP operations console</span>
            </span>
          </Link>
        </div>

        <div className="border-b border-white/10 px-3 py-3">
          <Link href="/dashboard/attention" className="flex items-center justify-between rounded-xl border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2.5 transition hover:border-amber-300/40 hover:bg-amber-400/10">
            <span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-300/80">Operator focus</span>
              <span className="mt-1 block text-xs text-zinc-300">Review what needs action</span>
            </span>
            <span aria-hidden className="text-amber-300">→</span>
          </Link>
        </div>

        <nav aria-label="Primary navigation" className="console-scroll flex-1 overflow-y-auto px-3 py-4">
          <div className="flex flex-col gap-6">
            {groups.map((group) => (
              <section key={group.group}>
                <h2 className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-600">
                  {group.group}
                </h2>
                <div className="flex flex-col gap-1">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.path}
                      href={item.path}
                      active={item.path === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(item.path)}
                    >
                      {item.label}
                    </NavLink>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </nav>

        <div className="border-t border-white/10 p-4">
          <div className="flex items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-700 text-xs font-semibold text-zinc-200">
              {fullName.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-zinc-200">{fullName}</div>
              <div className="mt-0.5 text-[11px] capitalize text-zinc-500">{role}</div>
            </div>
            <form action="/api/auth/logout" method="post">
              <button className="text-[11px] text-zinc-500 transition hover:text-rose-300">Sign out</button>
            </form>
          </div>
        </div>
      </aside>

      <div className="min-h-screen lg:pl-60">
        <header className="sticky top-0 z-20 flex min-h-14 items-center justify-between border-b border-white/10 bg-[#101516]/90 px-5 backdrop-blur-xl sm:px-8">
          <div className="flex items-center gap-3">
            <span className="size-2 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(69,172,135,0.7)]" aria-hidden />
            <span className="text-xs font-medium text-zinc-400">Operations online</span>
          </div>
          <div className="flex items-center gap-4 text-xs text-zinc-500">
            <Link href="/dashboard/setup" className="transition hover:text-zinc-200">Setup guide</Link>
            <span className="hidden text-zinc-700 sm:inline">/</span>
            <span className="hidden sm:inline">{tenantName}</span>
          </div>
        </header>
        <main className="mx-auto max-w-[1500px] px-5 py-7 sm:px-8 sm:py-10">{children}</main>
      </div>
    </div>
  );
}
