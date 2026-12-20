"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

interface Workspace {
  tenantId: string;
  name: string;
  slug: string;
  role: string;
  lastUsedAt: string | null;
  current: boolean;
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

  return (
    <div className="relative min-w-0" ref={container}>
      <button
        type="button"
        aria-label={"Current workspace: " + (currentName)}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-w-[190px] max-w-[min(68vw,320px)] items-center gap-3 rounded-xl border border-zinc-800/80 bg-zinc-900/70 px-3 py-2 text-left transition hover:border-zinc-700 hover:bg-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
      >
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-zinc-800 text-[11px] font-semibold text-zinc-300">
          {(currentName).trim().slice(0, 1).toUpperCase() || "W"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[9px] font-medium uppercase tracking-[.12em] text-zinc-500">Workspace</span>
          <span className="block truncate font-sans text-[13px] font-medium tracking-[-.01em] text-zinc-100">
            {currentName}
          </span>
        </span>
        <svg aria-hidden viewBox="0 0 20 20" className={"h-4 w-4 shrink-0 text-zinc-500 transition-transform " + (open ? "rotate-180" : "")} fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="m5 7.5 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open ? (
        <div role="dialog" aria-label="Workspace menu" className="absolute left-0 top-full z-50 mt-2 w-[min(340px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 p-2 shadow-[0_20px_60px_rgba(0,0,0,.55)]">
          <div className="px-3 pb-2 pt-2">
            <p className="text-[10px] font-medium uppercase tracking-[.14em] text-zinc-500">Your workspace</p>
            <p className="mt-1 truncate font-sans text-[14px] font-medium text-zinc-100">{currentName}</p>
          </div>
          {workspaces.length > 1 ? (
            <div className="my-1 space-y-0.5">
              {workspaces.map((workspace) => (
                <button
                  key={workspace.tenantId}
                  type="button"
                  disabled={switching !== null}
                  onClick={() => workspace.current ? setOpen(false) : void switchTo(workspace.tenantId)}
                  className={"flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[12.5px] transition hover:bg-zinc-900 disabled:opacity-50 " + (workspace.current ? "bg-zinc-900/80 text-zinc-100" : "text-zinc-400")}
                >
                  <span className="min-w-0 truncate">{workspace.name}</span>
                  <span className="ml-3 shrink-0 text-[10px] text-zinc-500">{switching === workspace.tenantId ? "Switching…" : workspace.current ? "Current" : ""}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="my-1 h-px bg-zinc-800/70" />
          <div className="space-y-0.5">
            <Link href={settingsHref} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2.5 text-[12.5px] text-zinc-300 transition hover:bg-zinc-900 hover:text-zinc-50">Workspace settings</Link>
            <Link href={membersHref} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2.5 text-[12.5px] text-zinc-300 transition hover:bg-zinc-900 hover:text-zinc-50">{canInvite ? "Invite users" : "Workspace members"}</Link>
            <Link href="/workspaces#create" onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2.5 text-[12.5px] text-zinc-300 transition hover:bg-zinc-900 hover:text-zinc-50">Create a workspace</Link>
            <Link href="/workspaces" onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2.5 text-[12.5px] text-zinc-500 transition hover:bg-zinc-900 hover:text-zinc-200">All workspaces</Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
