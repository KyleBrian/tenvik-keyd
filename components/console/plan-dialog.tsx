"use client";

/**
 * Changing the plan.
 *
 * A plan change is a rare action with an arithmetic consequence, and the
 * detail page used to give it a whole permanent card — a card with a
 * select in it, a second select beside it, and a button, taking up as
 * much space as the payment history. It is a modal now: opened from the
 * plan row, closed by Escape or by clicking away.
 */

import { useEffect, useRef, useState } from "react";

export function PlanDialog({
  subscriptionId,
  plans,
  currentPlanId,
}: {
  subscriptionId: string;
  plans: Array<{ id: string; name: string; priceMinor: bigint }>;
  currentPlanId: string;
}) {
  const [open, setOpen] = useState(false);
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

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[13px] font-medium text-emerald-400 hover:underline"
      >
        Change
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-zinc-50/60"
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
              Prorated downgrades generate most billing disputes. Scheduling
              the change for period end avoids the arithmetic entirely.
            </p>

            <form
              method="post"
              action={`/api/subscriptions/${subscriptionId}/plan`}
              className="mt-4 space-y-4"
            >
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
                  className="rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  Apply change
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
