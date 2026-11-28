"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * The quick actions on a row of the subscriber list.
 *
 * Pause and re-enable, from the list, without opening the profile. Those
 * are the two an operator needs when a customer rings and the account is
 * on the first page of results.
 *
 * A pause is the operator's decision and it survives a payment. A
 * suspension for non-payment is undone by the customer paying — and the
 * row says which one it is, so nobody re-enables a line the platform took
 * away for a reason that has not been fixed.
 */
export function SubscriberRowActions({
  subscriptionId,
  status,
  suspendReason,
}: {
  subscriptionId: string;
  status: string;
  suspendReason: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const isPaused = status === "suspended" && suspendReason === "operator_pause";

  // A line the platform suspended for non-payment comes back when the
  // customer pays. Re-enabling it by hand before they pay would undo the
  // dunning decision — so the button is not offered.
  const canResume = isPaused;

  // Pausing an active line, or taking a line the platform suspended into
  // the operator's own hands. An operator-paused line is already paused,
  // so it is not offered again.
  const canPause =
    !isPaused &&
    (status === "active" || status === "grace" || status === "suspended");

  async function act(action: string) {
    setBusy(true);
    setMessage(null);

    const form = new FormData();
    form.set("action", action);

    try {
      const response = await fetch(`/api/subscribers/${subscriptionId}`, {
        method: "POST",
        body: form,
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setMessage(data.error ?? "That did not work.");
        return;
      }

      setMessage(action === "pause" ? "Paused" : "Re-enabled");
      router.refresh();
    } catch {
      setMessage("Could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  if (status === "cancelled") {
    return <span className="text-[11px] text-zinc-600">—</span>;
  }

  return (
    <div className="flex items-center justify-end gap-1">
      {message ? (
        <span className="text-[12px] text-zinc-500">{message}</span>
      ) : null}

      {canPause ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => act("pause")}
          aria-label="Pause this subscriber"
          title="Pause this subscriber"
          className="inline-flex h-7 w-7 items-center justify-center rounded-panel border border-transparent text-zinc-500 transition-colors hover:border-zinc-800 hover:bg-zinc-800/60 hover:text-zinc-100 disabled:opacity-40"
        >
          <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden>
            <rect x="4" y="3" width="3" height="10" rx="1" />
            <rect x="9" y="3" width="3" height="10" rx="1" />
          </svg>
        </button>
      ) : null}

      {canResume ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => act("resume")}
          aria-label="Re-enable this subscriber"
          title="Re-enable this subscriber"
          className="inline-flex h-7 w-7 items-center justify-center rounded-panel border border-transparent text-zinc-500 transition-colors hover:border-zinc-800 hover:bg-zinc-800/60 hover:text-emerald-400 disabled:opacity-40"
        >
          <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden>
            <path d="M5 3.2v9.6a.6.6 0 0 0 .92.5l7.2-4.8a.6.6 0 0 0 0-1l-7.2-4.8A.6.6 0 0 0 5 3.2Z" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
