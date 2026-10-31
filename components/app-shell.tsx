"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navFor, type StaffRole } from "@/lib/routes";
import { NavLink } from "@/components/ui";
import { OrganisationSwitcher } from "@/components/organisation-switcher";

export function AppShell({ children, role, tenantName, fullName }: { children: React.ReactNode; role: StaffRole; tenantName: string; fullName: string }) {
  const pathname = usePathname();
  const groups = navFor(role);
  return <div className="flex min-h-screen bg-zinc-950 text-zinc-200">
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 lg:flex">
      <div className="border-b border-zinc-800 px-4 py-4"><OrganisationSwitcher currentName={tenantName} currentRole={role} /></div>
      <div className="border-b border-zinc-800 px-3 py-3"><Link href="/dashboard/attention" className="flex items-center justify-between border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-xs transition hover:bg-amber-400/10"><span><span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-300/80">Operator focus</span><span className="mt-1 block text-zinc-400">Review open work</span></span><span className="text-amber-300" aria-hidden>→</span></Link></div>
      <nav aria-label="Primary navigation" className="console-scroll flex-1 overflow-y-auto px-3 py-4"><div className="flex flex-col gap-5">{groups.map((group) => <section key={group.group}><h2 className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-600">{group.group}</h2><div className="flex flex-col gap-0.5">{group.items.map((item) => <NavLink key={item.path} href={item.path} active={item.path === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(item.path)}>{item.label}</NavLink>)}</div></section>)}</div></nav>
      <div className="border-t border-zinc-800 px-4 py-3"><div className="truncate text-xs text-zinc-300">{fullName}</div><div className="mt-0.5 flex items-center justify-between"><span className="text-[11px] capitalize text-zinc-500">{role}</span><form action="/api/auth/logout" method="post"><button className="text-[11px] text-zinc-500 hover:text-rose-400">Sign out</button></form></div></div>
    </aside>
    <div className="min-w-0 flex-1"><header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950/90 px-5 py-3 backdrop-blur lg:hidden"><div className="min-w-0 flex-1"><OrganisationSwitcher currentName={tenantName} currentRole={role} /></div><span className="shrink-0 text-[11px] capitalize text-zinc-500">{role}</span></header><main className="px-5 py-6 lg:px-8">{children}</main></div>
  </div>;
}
