"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

interface Workspace {
  tenantId: string;
  name: string;
  slug: string;
  role: string;
  lastUsedAt: string | null;
  current: boolean;
}

function MenuIcon({ name }: { name: "settings" | "users" | "apps" | "sites" | "network" | "work" | "billing" | "plus" | "chevron" }) {
  const paths: Record<string, ReactNode> = {
    settings: <><circle cx="10" cy="10" r="3" /><path d="m8.4 2.8.4-1h2.4l.4 1 1.5.9 1-.3 1.7 1.7-.3 1 .9 1.5 1 .4v2.4l-1 .4-.9 1.5.3 1-1.7 1.7-1-.3-1.5.9-.4 1H8.8l-.4-1-1.5-.9-1 .3-1.7-1.7.3-1-.9-1.5-1-.4V7.8l1-.4.9-1.5-.3-1 1.7-1.7 1 .3z" /></>,
    users: <><path d="M13 17v-1.2a3 3 0 0 0-3-3H5a3 3 0 0 0-3 3V17" /><circle cx="7.5" cy="7" r="3" /><path d="M14 4.2a3 3 0 0 1 0 5.6M16 12.8a3 3 0 0 1 2 2.9V17" /></>,
    apps: <><rect x="2" y="2" width="6" height="6" rx="1" /><rect x="12" y="2" width="6" height="6" rx="1" /><rect x="2" y="12" width="6" height="6" rx="1" /><rect x="12" y="12" width="6" height="6" rx="1" /></>,
    sites: <><path d="M3 18V5l7-3 7 3v13M3 18h14M7 8h.01M13 8h.01M7 12h.01M13 12h.01M9 18v-3h2v3" /></>,
    network: <><circle cx="10" cy="4" r="2" /><circle cx="4" cy="16" r="2" /><circle cx="16" cy="16" r="2" /><path d="M10 6v4M4 14v-2h12v2" /></>,
    work: <><rect x="2" y="6" width="16" height="11" rx="2" /><path d="M7 6V4h6v2M2 11h16M8 11v2h4v-2" /></>,
    billing: <><rect x="2" y="3" width="16" height="14" rx="2" /><path d="M2 8h16M6 13h3" /></>,
    plus: <><path d="M10 3v14M3 10h14" /></>,
    chevron: <path d="m5 7.5 5 5 5-5" />,
  };
  return <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

export function WorkspaceSwitcher({ currentName }: { currentName: string }) {
  const [open, setOpen] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [switching, setSwitching] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const current = workspaces.find((workspace) => workspace.current) ?? workspaces[0];
  const currentSlug = current?.slug;
  const canInvite = current?.role === "admin";
  const settingsHref = currentSlug ? "/workspaces/" + currentSlug : "/workspaces";
  const membersHref = currentSlug ? "/workspaces/" + currentSlug + "/members" : "/workspaces";
  const initials = currentName.trim().split(/\\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "W";

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/auth/organisations", { credentials: "same-origin" });
        if (!response.ok) return;
        const data = (await response.json()) as { organisations?: Workspace[] };
        if (!cancelled) setWorkspaces(data.organisations ?? []);
      } catch {
        // Keep the current workspace label available if the list cannot load.
      }
    }
    void load();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (container.current && !container.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function switchTo(tenantId: string) {
    setSwitching(tenantId);
    try {
      const response = await fetch("/api/auth/switch-organisation", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId }),
      });
      if (!response.ok) { setSwitching(null); return; }
      window.location.reload();
    } catch {
      setSwitching(null);
    }
  }

  const manageItems = [
    { label: "Apps", href: "/dashboard/integrations", icon: "apps" as const },
    { label: "Sites", href: "/dashboard/sites", icon: "sites" as const },
    { label: "Network", href: "/dashboard/network", icon: "network" as const },
    { label: "Work orders", href: "/dashboard/work-orders", icon: "work" as const },
    { label: "Billing", href: "/dashboard/billing", icon: "billing" as const },
  ];

  return (
    <div className="relative min-w-0" ref={container}>
      <button
        type="button"
        aria-label={"Current workspace: " + currentName}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-8 min-w-0 max-w-[min(68vw,320px)] items-center gap-2 rounded-md border border-zinc-200 bg-zinc-100 px-2.5 py-1.5 text-left text-zinc-900 transition hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
      >
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] bg-[#00A884] text-[10px] font-semibold text-white">{initials.slice(0, 1)}</span>
        <span className="block min-w-0 truncate font-sans text-[12.5px] font-semibold tracking-[-.01em]">{currentName}</span>
        <span className={"text-zinc-500 transition-transform " + (open ? "rotate-180" : "")}><MenuIcon name="chevron" /></span>
      </button>

      {open ? (
        <div role="dialog" aria-label="Workspace menu" className="absolute left-0 top-full z-50 mt-2 w-[min(340px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-[#E5E5E5] bg-white p-3 text-[#1A1A1A] shadow-[0_16px_48px_rgba(0,0,0,.18)]">
          <div className="flex items-center gap-3 px-1 py-1.5">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-[#00A884] text-lg font-semibold text-white">{initials.slice(0, 1)}</span>
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-semibold leading-5 text-[#1A1A1A]">{currentName}</span>
              <span className="mt-0.5 block text-[11px] capitalize text-[#777]">{current?.role?.replace(/_/g, " ") ?? "Workspace"}</span>
            </span>
          </div>

          {workspaces.length > 1 ? (
            <div className="mt-2 rounded-lg bg-[#F7F7F8] p-1">
              {workspaces.map((workspace) => (
                <button
                  key={workspace.tenantId}
                  type="button"
                  disabled={switching !== null}
                  onClick={() => workspace.current ? setOpen(false) : void switchTo(workspace.tenantId)}
                  className={"flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[12px] transition hover:bg-white disabled:opacity-50 " + (workspace.current ? "bg-white font-semibold text-[#1A1A1A]" : "text-[#555]")}
                >
                  <span className="min-w-0 truncate">{workspace.name}</span>
                  <span className="ml-3 shrink-0 text-[10px] text-[#888]">{switching === workspace.tenantId ? "Switching…" : workspace.current ? "Current" : ""}</span>
                </button>
              ))}
            </div>
          ) : null}

          <Link href="/dashboard" onClick={() => setOpen(false)} className="mt-3 flex h-10 w-full items-center justify-center rounded-full bg-[#1A1A1A] text-[12.5px] font-semibold text-white shadow-[0_0_0_3px_#E879F9] transition hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E879F9] focus-visible:ring-offset-2">
            Open workspace
          </Link>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link href={settingsHref} onClick={() => setOpen(false)} className="flex h-9 items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-[#F7F7F8] text-[11.5px] font-medium text-[#333] transition hover:bg-[#EEEEF0]">
              <MenuIcon name="settings" /> Settings
            </Link>
            <Link href={membersHref} onClick={() => setOpen(false)} className="flex h-9 items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-[#F7F7F8] text-[11.5px] font-medium text-[#333] transition hover:bg-[#EEEEF0]">
              <MenuIcon name="users" /> {canInvite ? "Invite users" : "Members"}
            </Link>
          </div>

          <div className="my-3 h-px bg-[#E5E5E5]" />
          <p className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[.12em] text-[#999]">Manage</p>
          <nav aria-label="Workspace management" className="space-y-0.5">
            {manageItems.map((item) => (
              <Link key={item.label} href={item.href} onClick={() => setOpen(false)} className="flex h-9 items-center gap-3 rounded-lg px-2.5 text-[12.5px] font-medium text-[#444] transition hover:bg-[#F7F7F8] hover:text-[#111]">
                <MenuIcon name={item.icon} />
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="mt-3 border-t border-[#E5E5E5] pt-3">
            <Link href="/workspaces#create" onClick={() => setOpen(false)} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-white text-[12px] font-semibold text-[#333] transition hover:bg-[#F7F7F8]">
              <MenuIcon name="plus" /> Create Workspace
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
