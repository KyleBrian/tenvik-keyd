"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Remove a webhook endpoint.
 *
 * It stops receiving events and keeps its delivery history. The button
 * says "Remove" because that is what the operator means, and the
 * confirmation says what it actually does — an endpoint that is disabled
 * still has every delivery it ever made, which is the record that says
 * what the receiver was sent and what it answered.
 */
export function IntegrationsEndpointRemove({ endpointId }: { endpointId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch(
        `/api/integrations/webhooks?id=${endpointId}`,
        { method: "DELETE" },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "The endpoint was not removed.");
        return;
      }

      setMessage(data.detail ?? "Removed.");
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
        onClick={remove}
        className="rounded-panel border border-rose-500/40 bg-transparent px-2.5 py-1 text-[12px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 hover:border-rose-500/70 disabled:opacity-50"
      >
        {busy ? "…" : "Remove"}
      </button>
      {message ? (
        <span className="text-[11.5px] text-emerald-400">{message}</span>
      ) : null}
      {error ? <span className="text-[11.5px] text-rose-500">{error}</span> : null}
    </div>
  );
}
