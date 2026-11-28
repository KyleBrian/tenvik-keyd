import Link from "next/link";
import {
  METRICS,
  countMetric,
  type SubscriberFacts,
  type SubscriberMetric,
} from "@/lib/subscriber-metrics";
import { PRIMARY_METRICS, isPrimaryMetric } from "@/lib/console/metrics";

/**
 * The subscribers page in two lines.
 *
 * THE WALL OF TILES
 * -----------------
 * The panel used to be twenty-five metric tiles in four groups, and the
 * table the operator actually came for sat three screens below them. The
 * tiles were also inverted: the COUNT was set in a small uppercase face
 * and the LABEL below it in a larger one, so the number was smaller than
 * the word describing it.
 *
 * Now the four that answer "what needs me now" lead — Online, Active,
 * Expiring soon, Expired — each with the figure as the hero. The other
 * twenty-one are one click away in "All metrics", and each one is still a
 * link that filters the table below. Nothing has been removed; it has
 * stopped shouting.
 *
 * EVERY NUMBER IS STILL A LINK
 * ----------------------------
 * A metric that cannot be opened is a decoration. "5 expiring today" only
 * earns its place if the operator can press it and be shown the five —
 * and then manage them. So each figure is a link that carries the metric
 * in the URL, and the table below filters on the same predicate the
 * number was counted with.
 */

function labelFor(key: string): string {
  return METRICS.find((m) => m.key === key)?.label ?? key;
}

function toneFor(key: string): "neutral" | "good" | "warn" | "bad" {
  if (key === "online") return "good";
  if (key === "expired") return "bad";
  if (key === "expiring_4_days") return "warn";
  return "neutral";
}

export interface SubscriberHealthProps {
  facts: SubscriberFacts[];
  activeMetric: SubscriberMetric;
  now: Date;
}

export function SubscriberHealth({
  facts,
  activeMetric,
  now,
}: SubscriberHealthProps) {
  const count = (metric: SubscriberMetric) => countMetric(facts, metric, now);

  const primary = PRIMARY_METRICS.map((key) => ({
    key,
    label: labelFor(key),
    count: count(key),
    tone: toneFor(key),
  }));

  const rest = METRICS.filter((m) => !isPrimaryMetric(m.key));

  return (
    <div>
      {/* THE STRIP. Four figures, the number as the hero, each one a link
          into the table below. */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-zinc-800 bg-zinc-800 lg:grid-cols-4">
        {primary.map((m) => {
          const active = activeMetric === m.key;
          return (
            <Link
              key={m.key}
              href={`?metric=${m.key}`}
              scroll={false}
              className={`group min-w-0 bg-zinc-900 px-5 py-4 transition-colors hover:bg-zinc-800/40 ${
                active ? "ring-1 ring-inset ring-emerald-500/50" : ""
              }`}
            >
              <div className="truncate text-[13px] text-zinc-500">{m.label}</div>
              <div
                className={`mt-1.5 text-[30px] font-medium leading-none tabular ${
                  m.tone === "good"
                    ? "text-emerald-400"
                    : m.tone === "bad"
                      ? "text-rose-500"
                      : m.tone === "warn"
                        ? "text-amber-500"
                        : "text-zinc-100"
                }`}
              >
                {m.count.toLocaleString("en-KE")}
              </div>
            </Link>
          );
        })}
      </div>

      {/* EVERYTHING ELSE, ONE CLICK AWAY. */}
      <details className="group mt-3">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-panel px-2 py-1 text-[13px] text-zinc-500 hover:text-zinc-100">
          <svg
            viewBox="0 0 12 12"
            width="10"
            height="10"
            aria-hidden
            className="transition-transform group-open:rotate-90"
          >
            <path
              d="M4 2.5 8 6l-4 3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          All metrics
        </summary>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {rest.map((m) => {
            const active = activeMetric === m.key;
            return (
              <Link
                key={m.key}
                href={`?metric=${m.key}`}
                scroll={false}
                title={m.note}
                className={`rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
                  active
                    ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-400"
                    : "border-zinc-800 bg-zinc-900 text-zinc-500 hover:border-zinc-700 hover:text-zinc-100"
                }`}
              >
                {m.label}
                <span className="ml-1.5 tabular text-zinc-600">
                  {count(m.key).toLocaleString("en-KE")}
                </span>
              </Link>
            );
          })}
        </div>
      </details>
    </div>
  );
}
