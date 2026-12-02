"use client";

import { useState } from "react";
import { Button } from "@/components/ui";

/**
 * Change the email address.
 *
 * Separate verification links go to the current and new addresses. Both
 * must be confirmed before the account email changes.
 */
export function EmailForm({ currentEmail }: { currentEmail: string }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/account/email", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };

      if (!response.ok) {
        setError(data.message ?? "That change could not be started.");
        setBusy(false);
        return;
      }

      setSent(true);
      setBusy(false);
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-4 py-3.5">
        <p className="text-[13px] leading-relaxed text-zinc-200">
          If the address can be used, we have sent separate verification links to{" "}
          {currentEmail} and the new address. Both mailboxes must confirm before
          your sign-in email changes.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-zinc-500">
          New email address
        </span>
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.co.ke"
          className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-500/60"
        />
        <span className="mt-1.5 block text-[12px] text-zinc-500">
          Currently {currentEmail}.
        </span>
      </label>

      {error ? (
        <p className="rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      <Button type="submit" disabled={busy || email.trim().length < 3}>
        {busy ? "Sending…" : "Send confirmation link"}
      </Button>
    </form>
  );
}
