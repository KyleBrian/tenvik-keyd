/**
 * The fair-use pieces.
 *
 * Two small things the usage screen needs that the kit does not carry: a
 * meter for "how much of the allowance is gone", and a badge for the
 * fair-use state.
 *
 * THE METER IS A FRACTION OF A LINE
 *
 * A gauge on a statement is a ruled line with part of it filled, because
 * that is the shape a reader already knows how to read. It is drawn in the
 * console's own colours — the accent while there is allowance left, the
 * danger colour once there is not — so it needs no legend and no key: a
 * reader who has seen one meter on this screen can read the next one.
 *
 * The bar is a bar and not a ring, for the same reason the rest of the
 * console is hairlines and rules rather than shadows: a console is read
 * like a statement.
 */

import { Badge } from "@/components/ui";
import type { FupState } from "@/lib/usage/fair-use";

/**
 * How much of the allowance is gone.
 *
 * The percentage is capped at a full bar: a subscriber two hundred percent
 * over their cap does not get a bar that runs off the end of the cell. The
 * overage is a figure of its own, in the column next to this one.
 */
export function CapMeter({ percent }: { percent: number }) {
  const width = Math.min(100, Math.max(0, percent));
  const over = percent > 100;

  return (
    <div className="flex items-center gap-2">
      <div
        aria-hidden
        className="h-1.5 w-20 overflow-hidden rounded-full bg-zinc-800"
      >
        <div
          className={`h-full rounded-full ${over ? "bg-rose-500" : "bg-emerald-400"}`}
          style={{ width: `${width}%` }}
        />
      </div>
      <span className="tabular text-[11px] text-zinc-400">
        {percent.toFixed(0)}%
      </span>
    </div>
  );
}

/**
 * The badge tone for each fair-use state.
 *
 * The kit's tones are fixed and the states here are the platform's, so the
 * mapping lives in this file rather than in the kit: the accent for a
 * subscriber inside their allowance, the attention colour for one over it
 * whose throttle has not gone out, the danger colour for one who has been
 * throttled, and the quiet grey for the two that are not decisions at all
 * — an uncapped plan and a period nobody has measured.
 */
const STATE_BADGE: Record<FupState, { value: string; label: string }> = {
  within: { value: "active", label: "within cap" },
  over: { value: "pending", label: "over cap" },
  throttled: { value: "suspended", label: "throttled" },
  unlimited: { value: "cancelled", label: "unlimited" },
  unmeasured: { value: "unknown", label: "not measured" },
};

export function FupStateBadge({ state }: { state: FupState }) {
  const badge = STATE_BADGE[state];
  return <Badge value={badge.value}>{badge.label}</Badge>;
}
