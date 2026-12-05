"use client";

import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";

declare global {
  interface Window {
    tenvikDesktop?: {
      startNativeLogin: (mode?: "login" | "signup", selectAccount?: boolean) => void;
      onNativeLoginError: (callback: (message: string) => void) => () => void;
    };
  }
}

const NativeAuth = registerPlugin<{
  startLogin: (options?: { selectAccount?: boolean }) => Promise<void>;
}>("NativeAuth");

/**
 * Visible only inside installed native clients. Auth0 always opens in the
 * system browser; a short-lived PKCE handoff returns the session to the
 * desktop cookie store or Android WebView.
 */
export function NativeAppSignIn({ mode = "login" }: { mode?: "login" | "signup" }) {
  const [platform, setPlatform] = useState<"desktop" | "android" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.tenvikDesktop?.startNativeLogin) {
      setPlatform("desktop");
      return window.tenvikDesktop.onNativeLoginError(setError);
    }

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
      setPlatform("android");
    }
  }, []);

  if (!platform || (mode === "signup" && platform !== "desktop")) return null;

  async function startLogin() {
    setError(null);
    try {
      if (platform === "desktop") {
        window.tenvikDesktop?.startNativeLogin(mode, forceAccountSelection);
      } else {
        await NativeAuth.startLogin({ selectAccount: forceAccountSelection });
      }
    } catch {
      setError("Secure app sign-in could not be started. Please try again.");
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void startLogin()}
        className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl border border-site-hair bg-site-panel px-4 text-sm font-medium text-site-ink transition-colors duration-150 hover:bg-site-panel/70 [@media(pointer:coarse)]:min-h-control-touch"
      >
        {mode === "signup"
          ? "Create account securely in Tenvik"
          : platform === "desktop"
            ? "Continue securely in Tenvik desktop"
            : "Continue securely in Tenvik app"}
      </button>
      {selectAccount && mode === "login" ? (
        <button
          type="button"
          onClick={() => void startLogin(true)}
          className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl border border-site-hair bg-transparent px-4 text-sm font-medium text-site-muted transition-colors duration-150 hover:bg-site-panel/70 hover:text-site-ink [@media(pointer:coarse)]:min-h-control-touch"
        >
          Use a different account
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="text-center text-xs text-site-copper">
          {error}
        </p>
      ) : null}
    </div>
  );
}
