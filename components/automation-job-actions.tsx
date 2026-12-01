"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * The actions on one queued job.
 *
 * Two of them, and they are different things. "Re-queue" puts a failed job
 * back in the queue for the worker to pick up on its next pass, with the
 * attempt counter reset. "Run now" calls the handler directly, inside the
 * job's own tenant, so the operator is not waiting for a tick that may or
 * may not be coming.
 *
 * Neither of them is offered on a job that has already finished. A job
 * that has run is a fact, and the queue does not rewrite facts.
 */
export function AutomationJobActions({
  jobId,
  status,
}: {
  jobId: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (status === "done") {
    return <span className="text-[11px] text-zinc-600">—</span>;
  }

  async function act(action: "requeue" | "run") {
    setBusy(action);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch(`/api/automation/jobs/${jobId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "That did not work.");
        return;
      }

      setMessage(data.message ?? data.detail ?? "Done.");
      router.refresh();
    } catch {
      setError("Could not reach the platform.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1.5">
        {status === "failed" ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => act("requeue")}
            className="rounded-panel border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[12px] font-medium text-zinc-200 transition-colors hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-50"
          >
            {busy === "requeue" ? "…" : "Re-queue"}
          </button>
        ) : null}

        <button
          type="button"
          disabled={busy !== null}
          onClick={() => act("run")}
          className="rounded-panel border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[12px] font-medium text-zinc-200 transition-colors hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-50"
        >
          {busy === "run" ? "…" : "Run now"}
        </button>
      </div>

      {message ? (
        <span className="max-w-[32ch] text-right text-[11.5px] text-emerald-400">
          {message}
        </span>
      ) : null}
      {error ? (
        <span className="max-w-[32ch] text-right text-[11.5px] text-rose-500">
          {error}
        </span>
      ) : null}
    </div>
  );
}
