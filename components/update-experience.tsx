"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type DesktopUpdateStatus = {
  status: "checking" | "available" | "downloading" | "downloaded" | "current" | "error";
  currentVersion?: string;
  version?: string;
  releaseNotes?: string;
  percent?: number;
  bytesPerSecond?: number;
  error?: string;
  checkedAt?: string;
};

type DesktopBridge = {
  getVersion: () => Promise<string>;
  checkForUpdates: () => void;
  downloadUpdate: () => void;
  installUpdate: () => void;
  onUpdateStatus: (callback: (status: DesktopUpdateStatus) => void) => () => void;
};

declare global {
  interface Window {
    tenvikDesktop?: DesktopBridge;
  }
}

export function UpdateExperience({ initialBuildId }: { initialBuildId: string }) {
  const [desktop, setDesktop] = useState(false);
  const [desktopVersion, setDesktopVersion] = useState("");
  const [desktopStatus, setDesktopStatus] = useState<DesktopUpdateStatus | null>(null);
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [webUpdate, setWebUpdate] = useState<{ buildId: string; version: string } | null>(null);
  const dismissedBuildId = useRef<string | null>(null);

  const checkDesktop = useCallback(() => {
    window.tenvikDesktop?.checkForUpdates();
    setDesktopOpen(true);
  }, []);

  useEffect(() => {
    const bridge = window.tenvikDesktop;
    if (bridge) {
      setDesktop(true);
      void bridge.getVersion().then(setDesktopVersion).catch(() => setDesktopVersion(""));
      const unsubscribe = bridge.onUpdateStatus((nextStatus) => {
        setDesktopStatus(nextStatus);
        if (["available", "downloading", "downloaded", "error"].includes(nextStatus.status)) {
          setDesktopOpen(true);
        }
      });
      return unsubscribe;
    }

    let active = true;
    const checkWebVersion = async () => {
      try {
        const response = await fetch("/api/version", {
          cache: "no-store",
          headers: { "cache-control": "no-cache" },
        });
        if (!response.ok) return;
        const latest = (await response.json()) as { buildId?: string; version?: string };
        if (!active || !latest.buildId || latest.buildId === "unknown" || initialBuildId === "unknown") return;
        if (latest.buildId !== initialBuildId && dismissedBuildId.current !== latest.buildId) {
          setWebUpdate({ buildId: latest.buildId, version: latest.version ?? "" });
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

  if (!desktop && !webUpdate) return null;

  if (!desktop && webUpdate) {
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

  const status = desktopStatus?.status ?? "idle";
  const isBusy = status === "checking" || status === "downloading";

  return (
    <div className="fixed bottom-5 right-5 z-[100]">
      {desktopOpen ? (
        <section
          aria-live="polite"
          className="w-[min(390px,calc(100vw-2.5rem))] overflow-hidden rounded-2xl border border-white/10 bg-[#101713] text-white shadow-2xl shadow-black/40"
        >
          <div className="flex items-start justify-between border-b border-white/10 px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Tenvik updates</p>
              <p className="mt-0.5 text-[11px] text-white/50">
                {desktopVersion ? `Installed version ${desktopVersion}` : "Desktop application"}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close update panel"
              onClick={() => setDesktopOpen(false)}
              className="rounded-lg px-2 py-1 text-lg leading-none text-white/50 hover:bg-white/10 hover:text-white"
            >
              ×
            </button>
          </div>
          <div className="p-4">
            {status === "available" && (
              <>
                <p className="text-sm font-semibold">Version {desktopStatus?.version} is available</p>
                <p className="mt-1 text-xs leading-5 text-white/60">Download the update now. Tenvik will keep running while it downloads.</p>
                {desktopStatus?.releaseNotes && (
                  <div className="mt-3 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-xl bg-white/5 p-3 text-xs leading-5 text-white/65">
                    {desktopStatus.releaseNotes}
                  </div>
                )}
                <button type="button" onClick={() => window.tenvikDesktop?.downloadUpdate()} className="mt-4 w-full rounded-xl bg-emerald-300 px-4 py-2.5 text-xs font-bold text-[#07110d] hover:bg-emerald-200">
                  Download update
                </button>
              </>
            )}
            {status === "checking" && <p className="text-sm text-white/75">Checking for updates…</p>}
            {status === "downloading" && (
              <>
                <p className="text-sm font-semibold">Downloading version {desktopStatus?.version}</p>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-emerald-300 transition-all" style={{ width: `${Math.max(0, Math.min(100, desktopStatus?.percent ?? 0))}%` }} />
                </div>
                <p className="mt-2 text-right text-xs tabular-nums text-white/55">{Math.round(desktopStatus?.percent ?? 0)}%</p>
              </>
            )}
            {status === "downloaded" && (
              <>
                <p className="text-sm font-semibold">Update ready to install</p>
                <p className="mt-1 text-xs leading-5 text-white/60">Tenvik will restart to finish installing version {desktopStatus?.version}.</p>
                <button type="button" onClick={() => window.tenvikDesktop?.installUpdate()} className="mt-4 w-full rounded-xl bg-emerald-300 px-4 py-2.5 text-xs font-bold text-[#07110d] hover:bg-emerald-200">
                  Restart &amp; install
                </button>
              </>
            )}
            {status === "current" && (
              <>
                <p className="text-sm text-white/75">You're up to date. You're running the latest desktop version.</p>
                <button type="button" onClick={checkDesktop} className="mt-3 rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold hover:bg-white/10">
                  Check again
                </button>
              </>
            )}
            {status === "error" && (
              <>
                <p className="text-sm font-semibold">We couldn't check for updates</p>
                <p className="mt-1 text-xs leading-5 text-white/60">{desktopStatus?.error || "Check your internet connection and try again."}</p>
                <button type="button" onClick={checkDesktop} className="mt-4 rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold hover:bg-white/10">
                  Try again
                </button>
              </>
            )}
            {status === "idle" && (
              <>
                <p className="text-sm text-white/70">Keep Tenvik up to date automatically.</p>
                <button type="button" onClick={checkDesktop} className="mt-3 w-full rounded-xl border border-white/15 px-4 py-2.5 text-xs font-semibold hover:bg-white/10">
                  Check for updates
                </button>
              </>
            )}
          </div>
        </section>
      ) : (
        <button
          type="button"
          onClick={() => {
            setDesktopOpen(true);
            if (!desktopStatus) checkDesktop();
          }}
          className="flex items-center gap-2 rounded-full border border-white/10 bg-[#101713] px-3.5 py-2.5 text-xs font-semibold text-white shadow-xl shadow-black/30 transition hover:border-emerald-300/40 hover:bg-[#17221b]"
          aria-label="Open Tenvik update centre"
        >
          <span className={isBusy ? "h-2 w-2 animate-pulse rounded-full bg-emerald-300" : "h-2 w-2 rounded-full bg-emerald-300"} />
          Updates
        </button>
      )}
    </div>
  );
}
