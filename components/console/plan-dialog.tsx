"use client";

/**
 * Changing the plan.
 *
 * A plan change is a rare action with an arithmetic consequence, so it is a
 * dialog rather than a permanent card on the page: opened from the plan row,
 * closed by Escape or by clicking away.
 *
 * The dialog posts with `fetch` and refreshes the page, the same way every
 * other action in the console does. It used to be a native form post, which
 * navigated the browser to the endpoint's JSON body — the operator pressed
 * "Apply change" and left the console for a page of JSON.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Outcome =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  | { kind: "saved"; message: string };

export function PlanDialog({
  subscriptionId,
  plans,
  currentPlanId,
}: {
  subscriptionId: string;
  plans: Array<{ id: string; name: string; priceMinor: bigint }>;
  currentPlanId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;

    setOutcome({ kind: "saving" });

    try {
      const response = await fetch(`/api/subscriptions/${subscriptionId}/plan`, {
        method: "POST",
        body: new FormData(form),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        scheduled?: boolean;
        plan?: string;
      };

      if (!response.ok) {
        setOutcome({
          kind: "error",
          message: data.error ?? "The plan could not be changed.",
        });
        return;
      }

      setOutcome({
        kind: "saved",
        message: data.scheduled
          ? `Scheduled: ${data.plan} at period end.`
          : `On ${data.plan} now.`,
      });
      setOpen(false);
      router.refresh();
    } catch {
      setOutcome({
        kind: "error",
        message: "The console could not reach the platform.",
      });
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-[13px] font-medium text-emerald-400 hover:underline"
        >
          Change
        </button>
        {outcome.kind === "saved" ? (
          <span role="status" className="text-[12px] text-zinc-500">
            {outcome.message}
          </span>
        ) : null}
      </div>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-zinc-950/70"
          />
          <div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-dialog-title"
            className="relative w-full max-w-[420px] rounded-panel border border-zinc-800 bg-zinc-900 p-5"
          >
            <h2
              id="plan-dialog-title"
              className="text-[16px] font-semibold text-zinc-50"
            >
              Change the plan
            </h2>
            <p className="mt-1 text-[13px] text-zinc-500">
              Period-end changes are not prorated.
            </p>

            <form onSubmit={onSubmit} className="mt-4 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-zinc-500">
                  New plan
                </span>
                <select
                  name="planId"
                  defaultValue={currentPlanId}
                  className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-ring-console"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — KES{" "}
                      {Number(p.priceMinor / 100n).toLocaleString("en-KE")}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-[13px] text-zinc-500">
                  When
                </span>
                <select
                  name="strategy"
                  defaultValue="period_end"
                  className="w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-ring-console"
                >
                  <option value="period_end">
                    At period end (no proration)
                  </option>
                  <option value="immediate">Immediately (prorated)</option>
                </select>
              </label>

              {outcome.kind === "error" ? (
                <p
                  role="alert"
                  className="rounded-panel border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-500"
                >
                  {outcome.message}
                </p>
              ) : null}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={outcome.kind === "saving"}
                  className="rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {outcome.kind === "saving" ? "Applying…" : "Apply change"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
