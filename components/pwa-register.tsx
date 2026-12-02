"use client";

import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";

declare global {
  interface Window {
    tenvikDesktop?: unknown;
  }
}

/**
 * Install the offline shell only in ordinary mobile/desktop browsers.
 * Electron and Capacitor clients have their own update and offline flows.
 */
export function PwaRegister() {
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !("serviceWorker" in navigator) ||
      Capacitor.isNativePlatform() ||
      Boolean(window.tenvikDesktop)
    ) {
      return;
    }

    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
      console.warn("Tenvik browser offline shell could not be registered:", error);
    });
  }, []);

  return null;
}
