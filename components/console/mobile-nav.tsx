"use client";

/**
 * The console navigation on a phone.
 *
 * The console had a thin header on small screens that showed the
 * organisation switcher and gave the operator no way to reach a page at
 * all. This is a drawer: it opens over the content, lists every group,
 * and closes when a destination is chosen.
 */

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";

export interface MobileNavGroup {
  group: string;
  items: Array<{ path: string; label: string }>;
}

export function MobileNav({
  groups,
  tenantName,
}: {
  groups: MobileNavGroup[];
  tenantName: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // A destination was chosen: get out of the way.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // The page behind the drawer must not scroll while the drawer is open.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-expanded={open}
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-panel border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-100"
      >
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden>
          <path
            d="M3 5h14M3 10h14M3 15h14"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-zinc-50/60"
          />
          <nav
            aria-label="Console navigation"
            className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col border-r border-zinc-800 bg-zinc-900"
          >
            <div className="border-b border-zinc-800 px-4 py-4">
              <div className="truncate text-[15px] font-semibold text-zinc-100">
                {tenantName}
              </div>
              <div className="text-[12px] text-zinc-500">Billing platform</div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
              {groups.map((g) => (
                <div key={g.group} className="mb-5">
                  <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-600">
                    {g.group}
                  </div>
                  {g.items.map((item) => {
                    const active =
                      item.path === "/dashboard"
                        ? pathname === "/dashboard"
                        : pathname === item.path ||
                          pathname.startsWith(`${item.path}/`);
                    return (
                      <Link
                        key={item.path}
                        href={item.path}
                        className={`block rounded-panel px-3 py-1.5 text-[13.5px] ${
                          active
                            ? "bg-emerald-500/10 font-semibold text-emerald-400"
                            : "text-zinc-500 hover:bg-zinc-800/50 hover:text-zinc-100"
                        }`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          </nav>
        </div>
      ) : null}
    </>
  );
}
