"use client";

/**
 * The console navigation on a phone.
 *
 * THE DRAWER
 *
 * It opens over the content, lists every group, and closes when a
 * destination is chosen.
 *
 * IT IS RENDERED IN A PORTAL
 *
 * This is the fix for a bug that made the mobile menu unusable, and it
 * is worth writing down because the cause is not obvious.
 *
 * The drawer is a fixed overlay: `position: fixed; inset: 0`. It is
 * rendered inside the console's mobile header, and that header carried
 * `backdrop-blur`.
 *
 * A `backdrop-filter` creates a containing block for fixed-position
 * descendants — that is what the filter specification says, and it is
 * what Chromium does. So the header became the drawer's containing
 * block, `inset: 0` resolved against the HEADER instead of the
 * viewport, and the drawer came out 62 pixels tall: exactly the height
 * of the header that contained it. The menu opened as a sliver with the
 * links cut off, which read on a phone as "the button does nothing".
 *
 * The blur was doing nothing anyway — the header is an opaque surface,
 * so there is nothing behind it to blur — and it is gone. The portal is
 * the belt to that pair of braces: rendering the drawer at the end of
 * the document means no ancestor can ever trap it again.
 */

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { createPortal } from "react-dom";
import { NavIcon } from "@/components/console/nav-icon";

export interface MobileNavGroup {
  group: string;
  items: Array<{ path: string; label: string }>;
}

export function MobileNav({
  groups,
}: {
  groups: MobileNavGroup[];
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const pathname = usePathname();
  const activeGroup = groups.find((group) => group.items.some((item) => item.path === "/dashboard" ? pathname === item.path : pathname === item.path || pathname.startsWith(`${item.path}/`)))?.group ?? "Overview";
  const [openGroups, setOpenGroups] = useState<string[]>([activeGroup]);

  useEffect(() => {
    setOpenGroups((current) => {
      const next = activeGroup === "Overview" ? current : current.filter((name) => name !== "Overview");
      return next.includes(activeGroup) ? next : [...next, activeGroup];
    });
  }, [activeGroup]);

  // The portal can only be opened from the browser.
  useEffect(() => {
    setMounted(true);
  }, []);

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

  // Escape closes it, because a drawer that can only be closed by
  // pressing its own button is a drawer somebody gets stuck in.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const drawer = open ? (
    <div className="fixed inset-0 z-50 lg:hidden">
      <button
        type="button"
        aria-label="Close navigation"
        onClick={() => setOpen(false)}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
      />
      <nav
        aria-label="Console navigation"
        className="absolute inset-y-0 left-0 flex w-[264px] max-w-[88vw] flex-col border-r border-white/10 bg-zinc-950 shadow-2xl shadow-black/40"
      >
        <div className="flex justify-end px-3 pt-3">
          <div className="flex justify-end py-1">
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close navigation"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100"
          >
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden>
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
          </div>
        </div>

        <nav aria-label="Console navigation" className="scrollbar-none min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
          {groups.map((group) => {
            const expanded = openGroups.includes(group.group);
            const groupActive = group.items.some((item) => pathname === item.path || pathname.startsWith(`${item.path}/`));
            return (
              <section key={group.group}>
                <button type="button" aria-expanded={expanded}
                  onClick={() => setOpenGroups((current) => expanded ? current.filter((name) => name !== group.group) : [...current, group.group])}
                  className={`flex min-h-10 w-full items-center justify-between rounded-md px-3 text-left text-[13px] font-semibold ${groupActive ? "text-zinc-100" : "text-zinc-400 hover:bg-zinc-900"}`}>
                  {group.group}
                  <svg aria-hidden viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m5 7.5 5 5 5-5" /></svg>
                </button>
                {expanded ? <div className="mt-1 space-y-0.5">{group.items.map((item) => {
                  const active = item.path === "/dashboard" ? pathname === "/dashboard" : pathname === item.path || pathname.startsWith(`${item.path}/`);
                  return <Link key={item.path} href={item.path} className={`flex min-h-10 items-center gap-2.5 rounded-md px-3 text-[14px] ${active ? "bg-emerald-500/[0.09] font-semibold text-emerald-400" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"}`}><NavIcon path={item.path} className="h-[17px] w-[17px] shrink-0 opacity-80" /><span className="truncate">{item.label}</span></Link>;
                })}</div> : null}
              </section>
            );
          })}
        </nav>
      </nav>
    </div>
  ) : null;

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

      {mounted && drawer
        ? createPortal(drawer, document.body)
        : null}
    </>
  );
}
