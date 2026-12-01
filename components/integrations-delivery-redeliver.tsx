"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Deliver one webhook again, by hand.
 *
 * Offered on the deliveries that failed, because the operator who has just
 * fixed their receiver wants to know now whether the fix worked — not after
 * the retry backoff has run out, and not at all on a deployment where
 * nothing is driving the queue.
 *
 * The delivery is the same row, with another attempt and another response
 * code. No second event is created, so the receiver does not have to be
 * idempotent for the platform's sake.
 */
export function IntegrationsDeliveryRedeliver({
  deliveryId,
}: {
  deliveryId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function redeliver() {
    setBusy(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch(
        `/api/integrations/webhooks/deliveries/${deliveryId}`,
        { method: "POST" },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "The delivery failed again.");
        return;
      }

      setMessage(data.detail ?? "Delivered.");
      router.refresh();
    } catch {
      setError("Could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={redeliver}
        className="rounded-panel border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[12px] font-medium text-zinc-200 transition-colors hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-50"
      >
        {busy ? "…" : "Deliver again"}
      </button>
      {message ? (
        <span className="max-w-[30ch] text-right text-[11.5px] text-emerald-400">
          {message}
        </span>
      ) : null}
      {error ? (
        <span className="max-w-[30ch] text-right text-[11.5px] text-rose-500">
          {error}
        </span>
      ) : null}
    </div>
  );
}
