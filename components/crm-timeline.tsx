import { Badge } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";
import type { CrmEvent, CrmEventKind } from "@/lib/crm-timeline";

/**
 * The timeline itself.
 *
 * A chronological list, newest first, with a rule down the side and a mark
 * on each line. The rule is the point: a customer's history is a sequence,
 * and a sequence reads as a sequence when the lines are visibly joined.
 * Each entry says what happened, who did it and when, and the money where
 * there was money.
 *
 * The kinds are kept in a column of their own because they are what an
 * operator scans for. "How much did they pay" and "when were they last on
 * the network" are different questions, and the answer to one should not
 * have to be read past the answer to the other.
 */
export function CrmTimeline({ events }: { events: CrmEvent[] }) {
  return (
    <ol className="relative space-y-4 border-l border-zinc-800 pl-5">
      {events.map((event) => (
        <li key={event.id} className="relative">
          <span
            aria-hidden
            className="absolute -left-[26px] top-[7px] h-2 w-2 rounded-full border border-zinc-700 bg-zinc-900"
          />

          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-[13.5px] font-medium text-zinc-100">
              {event.title}
            </span>
            <span className="font-mono text-[11.5px] text-zinc-500">
              {stamp(event.at)}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Badge value={tone(event)}>{label(event.kind)}</Badge>

            {event.amountMinor !== null ? (
              <span className="tabular text-[12.5px] text-zinc-300">
                {formatMoney(event.amountMinor)}
              </span>
            ) : null}

            {event.actor ? (
              <span className="text-[12px] text-zinc-500">by {event.actor}</span>
            ) : null}

            {event.status ? (
              <span className="text-[12px] text-zinc-500">
                {event.status.replace(/_/g, " ")}
              </span>
            ) : null}
          </div>

          {event.detail ? (
            <p className="mt-1 max-w-[70ch] text-[12.5px] leading-relaxed text-zinc-400">
              {event.detail}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * The tone a badge takes for a kind.
 *
 * A failed payment and a paid one are the same kind of event and opposite
 * facts, and the badge is where that difference is visible at a glance.
 */
function tone(event: CrmEvent): string {
  switch (event.kind) {
    case "note":
      return "pending";
    case "account":
      return "active";
    case "service":
      return "working";
    case "ticket":
      return "open";
    case "payment":
      if (event.status === "failed") return "failed";
      if (event.status === "reversed") return "reversed";
      return "paid";
    case "network":
      return event.status === "live" ? "active" : "unused";
    case "message":
      return "unused";
    default:
      return "unused";
  }
}

/** The word on the badge. */
function label(kind: CrmEventKind): string {
  switch (kind) {
    case "note":
      return "note";
    case "account":
      return "account";
    case "service":
      return "service";
    case "ticket":
      return "ticket";
    case "payment":
      return "money";
    case "network":
      return "network";
    case "message":
      return "message";
    default:
      return "event";
  }
}

/**
 * A timestamp, in UTC.
 *
 * UTC and not the browser's clock: the rows are written in UTC and read in
 * UTC, and a timeline that shifted by the reader's timezone would put a
 * payment at 03:00 the night before the invoice it settled.
 */
function stamp(at: Date): string {
  return `${at.toISOString().slice(0, 10)} ${at.toISOString().slice(11, 16)}`;
}
