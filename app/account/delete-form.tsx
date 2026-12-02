"use client";

import { useState } from "react";

/**
 * Account deletion is a two-step flow: fresh Auth0 authentication first,
 * then an explicit email confirmation on the return trip.
 */
export function DeleteAccountForm({
  currentEmail,
  confirmMode,
  error,
}: {
  currentEmail: string;
  confirmMode: boolean;
  error?: string | null;
}) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);

    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmEmail: email }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        auth0CleanupPending?: boolean;
      };

      if (!response.ok) {
        setNeedsReauth(result.error === "reauth_expired" || result.error === "reauth_required");
        setMessage(result.message ?? "The account could not be deleted.");
        setBusy(false);
        return;
      }

      if (result.auth0CleanupPending) {
        setMessage("Your Tenvik account is deleted and the Auth0 account is blocked. Auth0 cleanup needs administrator attention.");
        setBusy(false);
        return;
      }

      window.location.assign("/auth/logout");
    } catch {
      setMessage("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-panel border border-rose-900/60 bg-zinc-900">
      <div className="border-b border-rose-900/50 px-5 py-4">
        <h2 className="text-[15px] font-semibold text-zinc-50">Delete account</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">
          This removes your Tenvik identity, memberships and sessions. Your organisations and their business records remain.
        </p>
      </div>
      <div className="p-5">
        {error ? (
          <p className="mb-3 rounded-panel border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-200">
            {error}
          </p>
        ) : null}
        {confirmMode ? (
          <form onSubmit={submit} className="max-w-md space-y-3">
            <p className="text-[13px] text-zinc-300">
              Auth0 has re-authenticated your account. Type <strong>{currentEmail}</strong> to confirm permanent deletion.
            </p>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={currentEmail}
              className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            />
            {message ? <p className="text-[13px] text-rose-300">{message}</p> : null}
            {needsReauth ? (
              <a
                href="/api/account/delete/reauth"
                className="inline-flex rounded-panel border border-rose-800 px-4 py-2 text-[13px] font-medium text-rose-200 hover:bg-rose-950/40"
              >
                Restart Auth0 verification
              </a>
            ) : null}
            <button
              type="submit"
              disabled={busy || !email.trim()}
              className="rounded-panel bg-rose-700 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50"
            >
              {busy ? "Deleting…" : "Permanently delete account"}
            </button>
          </form>
        ) : (
          <div className="max-w-lg space-y-3">
            <p className="text-[13px] text-zinc-400">
              Deletion requires a fresh Auth0 sign-in, even if you are already signed in here.
            </p>
            <a
              href="/api/account/delete/reauth"
              className="inline-flex rounded-panel border border-rose-800 px-4 py-2 text-[13px] font-medium text-rose-200 hover:bg-rose-950/40"
            >
              Verify with Auth0 to continue
            </a>
          </div>
        )}
      </div>
    </section>
  );
}
