"use client";

/**
 * The danger zone.
 *
 * "Remove account" used to sit in the same card as "Change the account
 * number", styled identically, three inches apart. One of them ends the
 * service; the other renames a reference. That is not a distinction the
 * eye should have to make.
 *
 * So it is last, alone, and outlined in red — and behind a confirmation
 * that names the account, so nobody removes the wrong one.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";

export function DangerZone({
  subscriptionId,
  accountNumber,
}: {
  subscriptionId: string;
  accountNumber: string;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);

    const form = new FormData();
    form.set("action", "delete");

    try {
      const response = await fetch(`/api/subscribers/${subscriptionId}`, {
        method: "POST",
        body: form,
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "That did not work.");
        return;
      }

      router.push("/dashboard/subscribers");
      router.refresh();
    } catch {
      setError("The console could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  const button =
    "inline-flex items-center justify-center gap-1.5 rounded-panel px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <section className="mt-8 rounded-panel border border-rose-500/30 bg-zinc-900 p-5">
      <h2 className="text-[16px] font-semibold text-rose-500">Danger zone</h2>
      <p className="mt-1 max-w-[62ch] text-[13px] text-zinc-500">
        The credentials go and the subscription is cancelled. The customer,
        their invoices and their payment history are kept.
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-panel border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[12.5px] text-rose-500"
        >
          {error}
        </p>
      ) : null}

      <div className="mt-4">
        {confirm ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={remove}
              className={`${button} border border-rose-500/60 bg-transparent text-rose-500 hover:bg-rose-500/10`}
            >
              {busy
                ? "Removing…"
                : `Yes, remove ${accountNumber}`}
            </button>
            <button
              type="button"
              onClick={() => setConfirm(false)}
              className={`${button} border border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700`}
            >
              Keep it
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className={`${button} border border-rose-500/50 bg-transparent text-rose-500 hover:bg-rose-500/10`}
          >
            Remove the account
          </button>
        )}
      </div>
    </section>
  );
}
