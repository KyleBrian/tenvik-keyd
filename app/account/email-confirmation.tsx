"use client";

import { useState } from "react";
import { Button } from "@/components/ui";

export function EmailChangeConfirmation({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);

  async function confirm() {
    setBusy(true);
    setMessage(null);
    setError(false);
    setPending(false);

    try {
      const response = await fetch("/api/account/email/confirm", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
        email?: string;
        pending?: boolean;
      };

      if (!response.ok) {
        setError(true);
        setMessage(data.message ?? "This verification could not be completed.");
      } else {
        setPending(Boolean(data.pending));
        setMessage(
          data.pending
            ? data.message ?? "This mailbox is verified. Waiting for the other mailbox."
            : `Your Tenvik email address is now ${data.email ?? "updated"}.`,
        );
      }
    } catch {
      setError(true);
      setMessage("We could not reach Tenvik. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-xl rounded-panel border border-zinc-800 bg-zinc-900 p-5">
      <p className="text-[13px] leading-relaxed text-zinc-400">
        Sign in to the Tenvik account that requested this change before confirming.
        This link verifies control of one mailbox only. The account email changes
        after the current and new addresses have both confirmed.
      </p>
      {message ? (
        <p className={`mt-4 rounded-panel border px-3.5 py-2.5 text-[13px] ${error
          ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"}`}>
          {message}
        </p>
      ) : null}
      {(!message || pending || error) ? (
        <Button type="button" disabled={busy} onClick={confirm} className="mt-4">
          {busy ? "Checking…" : pending ? "Check verification status" : "Confirm this email address"}
        </Button>
      ) : null}
      <p className="mt-4 text-[12px] text-zinc-500">
        If you did not request this change, do not confirm it. Your existing
        email address will remain unchanged.
      </p>
    </div>
  );
}
