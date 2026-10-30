"use client";

/**
 * Client shell.
 *
 * Only the navigation highlighting needs to know the current URL, and that
 * requires usePathname(), which is a client hook. Splitting here keeps the
 * data-fetching pages as Server Components while the sidebar stays reactive.
 */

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
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 lg:flex">
        <div className="border-b border-zinc-800 px-4 py-4">
          <Link href="/dashboard" className="block">
            <div className="text-sm font-semibold tracking-tight text-zinc-50">
              {tenantName}
            </div>
            <div className="text-[11px] text-zinc-500">ISP Billing Platform</div>
          </Link>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {groups.map((g) => (
            <div key={g.group}>
              <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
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
          <div className="mt-0.5 flex items-center justify-between">
            <span className="text-[11px] capitalize text-zinc-500">{role}</span>
            <form action="/api/auth/logout" method="post">
              <button className="text-[11px] text-zinc-500 hover:text-rose-400">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-800 bg-zinc-950/90 px-5 py-3 backdrop-blur lg:hidden">
          <Link href="/dashboard" className="text-sm font-semibold text-zinc-50">
            {tenantName}
          </Link>
          <span className="text-[11px] capitalize text-zinc-500">{role}</span>
        </header>
        <main className="px-5 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
