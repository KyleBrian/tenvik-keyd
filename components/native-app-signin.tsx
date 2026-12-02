"use client";

import { useEffect, useState } from "react";

declare global {
  interface Window {
    tenvikDesktop?: {
      startNativeLogin: () => void;
    };
  }
}

/**
 * Visible only inside the installed Electron client. The Auth0 page still
 * opens in the system browser; the one-time PKCE handoff returns the session
 * to the desktop application's own cookie store.
 */
export function NativeAppSignIn() {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    setAvailable(typeof window !== "undefined" && Boolean(window.tenvikDesktop?.startNativeLogin));
  }, []);

  if (!available) return null;

  return (
    <button
      type="button"
      onClick={() => window.tenvikDesktop?.startNativeLogin()}
      className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl border border-site-hair bg-site-panel px-4 text-sm font-medium text-site-ink transition-colors duration-150 hover:bg-site-panel/70 [@media(pointer:coarse)]:min-h-control-touch"
    >
      Continue securely in Tenvik desktop
    </button>
  );
}
