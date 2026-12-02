"use client";

import { useEffect, useRef, useState } from "react";

export function UpdateExperience({ initialBuildId }: { initialBuildId: string }) {
  const [webUpdate, setWebUpdate] = useState<{ buildId: string } | null>(null);
  const dismissedBuildId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const checkWebVersion = async () => {
      try {
        const response = await fetch("/api/version", {
          cache: "no-store",
          headers: { "cache-control": "no-cache" },
        });
        if (!response.ok) return;
        const latest = (await response.json()) as { buildId?: string };
        if (!active || !latest.buildId || latest.buildId === "unknown" || initialBuildId === "unknown") return;
        if (latest.buildId !== initialBuildId && dismissedBuildId.current !== latest.buildId) {
          setWebUpdate({ buildId: latest.buildId });
        }
      } catch {
        // Version checks are best-effort and must never interrupt normal use.
      }
    };

    const initialTimer = window.setTimeout(() => void checkWebVersion(), 45_000);
    const interval = window.setInterval(() => void checkWebVersion(), 90_000);
    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [initialBuildId]);

  if (!webUpdate) return null;

  return (
    <aside
      aria-live="polite"
      className="fixed bottom-5 right-5 z-[100] w-[min(420px,calc(100vw-2.5rem))] rounded-2xl border border-emerald-400/25 bg-[#101713] p-4 text-white shadow-2xl shadow-black/30"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-300/10 text-lg text-emerald-300">↻</div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">A new version of Tenvik is ready</p>
          <p className="mt-1 text-xs leading-5 text-white/65">
            Refresh to load the latest improvements. Your account and saved data stay on the server.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-emerald-300 px-3 py-2 text-xs font-semibold text-[#07110d] transition hover:bg-emerald-200"
            >
              Refresh now
            </button>
            <button
              type="button"
              onClick={() => {
                dismissedBuildId.current = webUpdate.buildId;
                setWebUpdate(null);
              }}
              className="rounded-lg px-3 py-2 text-xs font-medium text-white/70 transition hover:bg-white/10 hover:text-white"
            >
              Later
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
