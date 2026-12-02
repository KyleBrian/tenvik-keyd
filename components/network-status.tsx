"use client";

import { useEffect, useState } from "react";

/**
 * A small, global connection-state notice.
 *
 * navigator.onLine is a connectivity hint, not proof that the API or
 * production host is reachable. The copy therefore reports the device's
 * connection state without claiming that every backend service is healthy.
 *
 * This covers connection loss after the application has loaded. It cannot
 * replace a native launch-time fallback when the remote application cannot
 * be fetched at all; that limitation belongs to the hosted-WebView architecture.
 */
export function NetworkStatus() {
  const [online, setOnline] = useState(true);
  const [showRestored, setShowRestored] = useState(false);

  useEffect(() => {
    let restoredTimer: number | undefined;

    const handleOffline = () => {
      if (restoredTimer !== undefined) {
        window.clearTimeout(restoredTimer);
        restoredTimer = undefined;
      }
      setShowRestored(false);
      setOnline(false);
    };

    const handleOnline = () => {
      setOnline(true);
      setShowRestored(true);
      if (restoredTimer !== undefined) {
        window.clearTimeout(restoredTimer);
      }
      restoredTimer = window.setTimeout(() => {
        setShowRestored(false);
        restoredTimer = undefined;
      }, 4000);
    };

    setOnline(navigator.onLine);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (restoredTimer !== undefined) {
        window.clearTimeout(restoredTimer);
      }
    };
  }, []);

  if (online && !showRestored) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 top-0 z-[100] px-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))]"
    >
      <div
        className={`mx-auto max-w-xl rounded-xl border px-4 py-3 text-sm shadow-lg ${
          online
            ? "border-emerald-400/30 bg-zinc-950 text-emerald-200"
            : "border-amber-400/30 bg-zinc-950 text-amber-100"
        }`}
      >
        {online
          ? "Connection restored. You're back online."
          : "You're offline. Tenvik needs an internet connection; changes may not load or save."}
      </div>
    </div>
  );
}
