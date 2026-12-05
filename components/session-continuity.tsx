"use client";

import { useEffect } from "react";
import { SESSION_RENEW_INTERVAL_MS } from "@/lib/session-policy";

/**
 * Refreshes the HTTP-only session cookie without exposing its token to
 * JavaScript. It runs on entry and while the app is visible, at most once
 * every twelve hours. A backgrounded app does not keep extending sessions.
 */
export function SessionContinuity() {
  useEffect(() => {
    let lastRenewedAt = 0;
    let lastAttemptAt = 0;
    let inFlight = false;
    const retryDelayMs = 5 * 60 * 1000;

    async function renewIfDue(force = false) {
      if (document.visibilityState !== "visible" || inFlight) return;

      const now = Date.now();
      if (!force && now - lastRenewedAt < SESSION_RENEW_INTERVAL_MS) return;
      if (now - lastAttemptAt < retryDelayMs) return;

      inFlight = true;
      lastAttemptAt = now;
      try {
        const response = await fetch("/api/auth/session/refresh", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "x-tenvik-session-refresh": "1" },
        });
        // A 204 means there is no Tenvik session on this public page.
        // A 401 means a formerly-present session expired or was revoked; the
        // server has cleared its cookie, so reload to let protected layouts
        // return the user to sign-in instead of leaving stale console UI open.
        if (response.status === 401) {
          window.location.reload();
          return;
        }
        if (response.ok) lastRenewedAt = Date.now();
      } catch {
        // Network interruptions are retried on a later focus/visibility event.
      } finally {
        inFlight = false;
      }
    }

    void renewIfDue(true);
    const interval = window.setInterval(() => void renewIfDue(), 5 * 60 * 1000);
    const onFocus = () => void renewIfDue();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void renewIfDue();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return null;
}
