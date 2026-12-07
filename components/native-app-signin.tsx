"use client";

import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { auth0BridgeReturnTo } from "@/lib/return-to";

declare global {
  interface Window {
    tenvikDesktop?: {
      startNativeLogin: (mode?: "login" | "signup", selectAccount?: boolean) => void;
      onNativeLoginError: (callback: (message: string) => void) => () => void;
      getSiteRuntimeStatus: () => Promise<{
        state: "running";
        configured: boolean;
        routerCount: number;
        managementEnrolled: boolean;
        cloudBaseUrl: string;
        pollIntervalSeconds: number;
      } | null>;
    };
  }
}

const NativeAuth = registerPlugin<{
  startLogin: (options?: {
    mode?: "login" | "signup";
    selectAccount?: boolean;
  }) => Promise<void>;
}>("NativeAuth");

/**
 * Installed clients use the secure system-mediated Auth0 flow and PKCE
 * handoff. Browser users use the ordinary Auth0 redirect in the same tab.
 */
export function NativeAppSignIn({
  mode = "login",
  selectAccount = false,
  next,
}: {
  mode?: "login" | "signup";
  selectAccount?: boolean;
  next?: string | null;
}) {
  const [platform, setPlatform] = useState<"desktop" | "android" | "web" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.tenvikDesktop?.startNativeLogin) {
      setPlatform("desktop");
      return window.tenvikDesktop.onNativeLoginError(setError);
    }

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
      setPlatform("android");
      return;
    }

    setPlatform("web");
  }, []);

  if (!platform) return null;

  if (platform === "web") {
    const auth0Url = new URL("/auth/login", window.location.origin);
    auth0Url.searchParams.set("returnTo", auth0BridgeReturnTo(next ?? null));
    if (mode === "signup") auth0Url.searchParams.set("screen_hint", "signup");

    const accountSwitchUrl = new URL("/api/auth/account-switch", window.location.origin);
    if (next) accountSwitchUrl.searchParams.set("next", next);

    return (
      <div className="space-y-2">
        <a
          href={auth0Url.toString()}
          className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl bg-site-accent px-4 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight [@media(pointer:coarse)]:min-h-control-touch"
        >
          {mode === "signup" ? "Create the account" : "Sign in to the console"}
        </a>
        {selectAccount && mode === "login" ? (
          <a
            href={accountSwitchUrl.toString()}
            className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl border border-site-hair bg-site-panel px-4 text-sm font-medium text-site-ink transition-colors duration-150 hover:bg-site-panel/70 [@media(pointer:coarse)]:min-h-control-touch"
          >
            Use a different account
          </a>
        ) : null}
      </div>
    );
  }

  async function startLogin(forceAccountSelection = false) {
    setError(null);
    try {
      if (platform === "desktop") {
        window.tenvikDesktop?.startNativeLogin(mode, forceAccountSelection);
      } else {
        await NativeAuth.startLogin({
          mode,
          selectAccount: forceAccountSelection,
        });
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
