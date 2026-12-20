"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

interface Workspace {
  tenantId: string;
  name: string;
  slug: string;
  role: string;
  lastUsedAt: string | null;
  current: boolean;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 7.5 5 5 5-5" />
    </svg>
  );
}

export function WorkspaceSwitcher({ currentName, variant = "sidebar" }: { currentName: string; variant?: "sidebar" | "navbar" }) {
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
        // The current workspace name remains available if the list cannot load.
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
    <div className="relative w-full" ref={container}>
      <button
        type="button"
        aria-label={"Workspace: " + currentName}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={variant === "navbar" ? "flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-zinc-100 transition hover:bg-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60" : "flex min-h-[48px] w-full items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-left text-zinc-100 transition hover:border-zinc-700 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"}
      >
        <span className={variant === "navbar" ? "flex min-w-0 items-center gap-2" : "min-w-0"}>
          <span className={variant === "navbar" ? "shrink-0 text-[10px] font-semibold uppercase tracking-[.12em] text-zinc-500" : "block text-[9px] font-semibold uppercase leading-3 tracking-[.14em] text-zinc-500"}>Workspace</span>
          <span className={variant === "navbar" ? "truncate text-[13px] font-semibold leading-4 tracking-[-.01em] text-zinc-100" : "mt-0.5 block truncate text-[13px] font-semibold leading-4 tracking-[-.01em] text-zinc-100"}>{currentName}</span>
        </span>
        <Chevron open={open} />
      </button>

      {open ? (
        <div role="dialog" aria-label="Workspace menu" className="absolute left-0 top-full z-50 mt-2 max-h-[min(70vh,520px)] w-full min-w-[208px] overflow-y-auto overscroll-contain rounded-xl border border-zinc-800 bg-zinc-900 p-2.5 text-zinc-100 shadow-[0_16px_40px_rgba(0,0,0,.35)]">
          {workspaces.length > 1 ? (
            <div className="space-y-0.5">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[.1em] text-zinc-500">Switch workspace</p>
              {workspaces.map((workspace) => (
                <button
                  key={workspace.tenantId}
                  type="button"
                  disabled={switching !== null}
                  onClick={() => workspace.current ? setOpen(false) : void switchTo(workspace.tenantId)}
                  className={"flex min-h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[12px] transition hover:bg-zinc-800 disabled:opacity-50 " + (workspace.current ? "bg-zinc-800 font-semibold text-zinc-100" : "text-zinc-300")}
                >
                  <span className="min-w-0 truncate">{workspace.name}</span>
                  <span className="shrink-0 text-[10px] text-zinc-500">{switching === workspace.tenantId ? "Switching…" : workspace.current ? "Current" : ""}</span>
                </button>
              ))}
              <div className="my-2 h-px bg-zinc-800" />
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-1.5">
            <Link href={settingsHref} onClick={() => setOpen(false)} className="flex min-h-9 items-center justify-center rounded-md border border-zinc-800 bg-zinc-800 px-2 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-700">Settings</Link>
            <Link href={membersHref} onClick={() => setOpen(false)} className="flex min-h-9 items-center justify-center rounded-md border border-zinc-800 bg-zinc-800 px-2 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-700">{canInvite ? "Invite users" : "Members"}</Link>
          </div>
          <Link href="/workspaces#create" onClick={() => setOpen(false)} className="mt-1.5 flex min-h-9 w-full items-center justify-center gap-2 rounded-md border border-zinc-700 bg-zinc-950 px-2 text-[11px] font-semibold text-zinc-200 transition hover:bg-zinc-800">
            <span aria-hidden className="text-base leading-none">+</span> Create workspace
          </Link>
        </div>
      ) : null}
    </div>
  );
}
