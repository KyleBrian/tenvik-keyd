"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * The moves on one work order.
 *
 * The buttons offered are the moves the platform will accept from where the
 * order is now, and the rules for that live in lib/work-orders.ts — the
 * page and the route read the same list, so a button that is offered is a
 * button that works.
 *
 * A finished order has no buttons on it. It is finished: the visit
 * happened, and the platform does not move it again.
 */
export function WorkOrderActions({
  workOrderId,
  moves,
  staff,
  currentAssignee,
}: {
  workOrderId: string;
  moves: string[];
  staff: Array<{ id: string; fullName: string; role: string }>;
  currentAssignee: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [assignee, setAssignee] = useState(currentAssignee ?? "");

  if (moves.length === 0) {
    return <span className="text-[11px] text-zinc-600">—</span>;
  }

  async function act(action: string) {
    setBusy(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch(`/api/work-orders/${workOrderId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          ...(action === "assign" ? { assignedToId: assignee } : {}),
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error ?? "That did not work.");
        return;
      }

      setMessage(data.detail ?? "Done.");
      router.refresh();
    } catch {
      setError("Could not reach the platform.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {moves.includes("assign") ? (
        <select
          value={assignee}
          onChange={(event) => setAssignee(event.target.value)}
          aria-label="Assign this work order"
          className="rounded-panel border border-zinc-800 bg-zinc-950 px-2 py-1 text-[12px] text-zinc-300"
        >
          <option value="">Unassigned</option>
          {staff.map((person) => (
            <option key={person.id} value={person.id}>
              {person.fullName}
            </option>
          ))}
        </select>
      ) : null}

      {moves.map((move) => (
        <button
          key={move}
          type="button"
          disabled={busy || (move === "assign" && !assignee)}
          onClick={() => act(move)}
          className={
            move === "cancel"
              ? "rounded-panel border border-rose-500/40 bg-transparent px-2.5 py-1 text-[12px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 disabled:opacity-50"
              : "rounded-panel border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[12px] font-medium text-zinc-200 transition-colors hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-50"
          }
        >
          {label(move)}
        </button>
      ))}

      {message ? (
        <span className="w-full text-right text-[11.5px] text-emerald-400">
          {message}
        </span>
      ) : null}
      {error ? (
        <span className="w-full text-right text-[11.5px] text-rose-500">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** The word on the button. */
function label(move: string): string {
  switch (move) {
    case "assign":
      return "Assign";
    case "dispatch":
      return "Dispatch";
    case "start":
      return "Start";
    case "complete":
      return "Complete";
    case "cancel":
      return "Cancel";
    default:
      return move;
  }
}
