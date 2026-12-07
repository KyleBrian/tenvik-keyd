"use client";

import { useCallback, useEffect, useState } from "react";

interface SiteRuntimeStatus {
  state: "running";
  configured: boolean;
  routerCount: number;
  managementEnrolled: boolean;
  cloudBaseUrl: string;
  pollIntervalSeconds: number;
}

type DesktopWindow = Window & {
  tenvikDesktop?: {
    getSiteRuntimeStatus?: () => Promise<SiteRuntimeStatus | null>;
    openSetupBroker?: () => Promise<{ opened: boolean }>;
  };
};

export function LocalSiteRuntimeStatus() {
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState<SiteRuntimeStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingBroker, setOpeningBroker] = useState(false);
  const [brokerError, setBrokerError] = useState<string | null>(null);

  const openSetupAssistant = useCallback(async () => {
    const bridge = (window as DesktopWindow).tenvikDesktop;
    if (!bridge?.openSetupBroker) return;
    setOpeningBroker(true);
    setBrokerError(null);
    try {
      await bridge.openSetupBroker();
    } catch (failure) {
      setBrokerError(failure instanceof Error ? failure.message : "The Tenvik setup assistant could not be opened.");
    } finally {
      setOpeningBroker(false);
    }
  }, []);

  const check = useCallback(async () => {
    const bridge = (window as DesktopWindow).tenvikDesktop;
    if (!bridge?.getSiteRuntimeStatus) return;

    setLoading(true);
    setError(null);
    try {
      const result = await bridge.getSiteRuntimeStatus();
      if (!result) {
        setSupported(false);
        return;
      }
      setStatus(result);
    } catch (failure) {
      setStatus(null);
      setError(failure instanceof Error ? failure.message : "The local Tenvik service could not be reached.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const bridge = (window as DesktopWindow).tenvikDesktop;
    if (!bridge?.getSiteRuntimeStatus) return;
    setSupported(true);
    void check();
  }, [check]);

  if (!supported) return null;

  return (
    <section
      aria-labelledby="local-site-runtime-title"
      className="mb-4 rounded-panel border border-zinc-800 bg-zinc-950/70 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">
            This computer
          </p>
          <h3 id="local-site-runtime-title" className="mt-1 text-sm font-semibold text-zinc-100">
            Tenvik site service
          </h3>
          <p className="mt-1 text-xs leading-5 text-zinc-500">
            Local service health is checked directly on this Windows computer. It is separate from the cloud connector&apos;s last check-in.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void openSetupAssistant()}
            disabled={openingBroker || !(window as DesktopWindow).tenvikDesktop?.openSetupBroker}
            className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-900/50 disabled:opacity-50"
          >
            {openingBroker ? "Opening…" : "Open setup assistant"}
          </button>
          <button
            type="button"
            onClick={() => void check()}
            disabled={loading}
            className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
          >
            {loading ? "Checking…" : "Check again"}
          </button>
        </div>
      </div>

      {brokerError ? (
        <p role="status" className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-5 text-amber-200">
          {brokerError}
        </p>
      ) : null}

      {status ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
            <p className="text-[10px] uppercase tracking-wide text-zinc-500">Service</p>
            <p className="mt-1 text-sm font-medium text-emerald-300">Running</p>
          </div>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
            <p className="text-[10px] uppercase tracking-wide text-zinc-500">Local router credentials</p>
            <p className="mt-1 text-sm font-medium text-zinc-100">{status.routerCount}</p>
          </div>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
            <p className="text-[10px] uppercase tracking-wide text-zinc-500">Management identity</p>
            <p className="mt-1 text-sm font-medium text-zinc-100">
              {status.managementEnrolled ? "Enrolled" : "Not enrolled"}
            </p>
          </div>
        </div>
      ) : error ? (
        <p role="status" className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-5 text-amber-200">
          {error}
        </p>
      ) : (
        <p className="mt-3 text-xs text-zinc-500">
          {loading ? "Checking the local service…" : "Local service status has not been checked."}
        </p>
      )}
    </section>
  );
}
