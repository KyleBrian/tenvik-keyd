"use client";

import { useState } from "react";

/**
 * The desktop app's own sign-in form.
 *
 * It posts to the platform over HTTPS, which stores the session cookie on the
 * app's own window, and then loads the console. The window never leaves the
 * platform's origin, so there is no browser handoff to fail.
 *
 * Sign-up still opens the browser, because creating an account needs Auth0's
 * hosted pages.
 */
export function DesktopPasswordSignIn({ next }: { next?: string | null }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // True when this deployment cannot check the password itself, so the only
  // working way in is the secure Auth0 page. Showing that instead of a plain
  // error keeps the operator inside the app window.
  const [useSecurePage, setUseSecurePage] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/desktop/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        redirectTo?: string;
        error?: string;
      };

      if (!response.ok) {
        if (result.error === "password_grant_disabled") {
          setUseSecurePage(true);
          return;
        }
        setError(messageFor(result.error));
        return;
      }

      window.location.assign(result.redirectTo ?? next ?? "/desktop");
    } catch {
      setError("Tenvik could not be reached. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const signUpUrl = new URL("/sign-up", window.location.origin);
  signUpUrl.searchParams.set("next", next ?? "/desktop");

  // The hosted page stays in the app window too. It is the way in when the
  // account uses extra verification, a social login, or another account.
  const hostedUrl = new URL("/auth/login", window.location.origin);
  hostedUrl.searchParams.set("returnTo", next ?? "/desktop");

  if (useSecurePage) {
    return (
      <div className="space-y-4">
        <p className="rounded-xl border border-site-hair bg-site-ground px-4 py-3 text-[13px] leading-relaxed text-site-ink">
          This deployment does not check passwords inside the app yet. Sign in
          on the secure page. It opens here in this same window, not in a
          browser.
        </p>

        <a
          href={hostedUrl.toString()}
          className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl bg-site-accent px-4 text-center text-sm font-semibold text-site-ground transition-colors duration-150 hover:bg-site-accentLight"
        >
          Continue on the secure page
        </a>

        <button
          type="button"
          onClick={() => {
            setUseSecurePage(false);
            setError(null);
          }}
          className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl border border-site-hair bg-transparent px-4 text-center text-sm font-medium text-site-ink transition-colors duration-150 hover:bg-site-raised"
        >
          Try the email and password again
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block">
        <span className="eyebrow block">Email</span>
        <input
          type="email"
          name="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@yourisp.co.ke"
          className="mt-2.5 h-control w-full rounded-panel border border-site-hair bg-site-ground px-4 text-[15px] text-site-ink focus-ring transition-colors duration-150 placeholder:text-site-faint focus:border-site-accent"
        />
      </label>

      <label className="block">
        <span className="eyebrow block">Password</span>
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-2.5 h-control w-full rounded-panel border border-site-hair bg-site-ground px-4 text-[15px] text-site-ink focus-ring transition-colors duration-150 focus:border-site-accent"
        />
      </label>

      {error ? (
        <p role="alert" className="rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[13px] leading-relaxed text-site-ink">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={busy}
        className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl bg-site-accent px-4 text-sm font-semibold text-site-ground transition-colors duration-150 hover:bg-site-accentLight disabled:opacity-60"
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>

      <a
        href={hostedUrl.toString()}
        className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl border border-site-hair bg-site-panel px-4 text-center text-sm font-medium text-site-ink transition-colors duration-150 hover:bg-site-panel/70"
      >
        Sign in with the secure page instead
      </a>

      <a
        href={signUpUrl.toString()}
        className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl border border-site-hair bg-transparent px-4 text-center text-sm font-medium text-site-ink transition-colors duration-150 hover:bg-site-raised"
      >
        New to Tenvik? Create an account
      </a>
    </form>
  );
}

function messageFor(code: string | undefined): string {
  switch (code) {
    case "invalid_credentials":
      return "That email and password do not match. Check them and try again.";
    case "email_unverified":
      return "Verify your email address first. Check your inbox for the link, then sign in again.";
    case "mfa_required":
      return "This account uses extra verification. Finish signing in on the website, then return here.";
    case "password_grant_disabled":
      return "This deployment cannot check passwords inside the app yet. Use the secure page.";
    case "organisation_inactive":
      return "Your access to that organisation is not active. Ask an administrator.";
    case "identity_conflict":
      return "This account is already linked to a different Tenvik identity. Contact support.";
    case "sign_in_unavailable":
      return "The sign-in service is not reachable right now. Try again in a moment.";
    default:
      return "Sign-in did not complete. Try again.";
  }
}
