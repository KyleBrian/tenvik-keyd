import Link from "next/link";
import {
  METRICS,
  SALES_WINDOWS,
  countMetric,
  registrationsInWindow,
  salesInWindow,
  topLoginRequests,
  type SubscriberFacts,
  type SubscriberMetric,
} from "@/lib/subscriber-metrics";
import { splitCurrency } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";

/**
 * The subscriber health panel.
 *
 * EVERY NUMBER IS A LINK.
 *
 * A metric that cannot be opened is a decoration. "5 expiring today" only
 * earns its place if the operator can press it and be shown the five —
 * and then manage them. So each figure is a link that carries the metric
 * in the URL, and the table below the panel filters on the same
 * predicate the number was counted with.
 *
 * THE GROUPS
 *
 * What the subscriber is now, how the book is moving, what it cost, and
 * what is about to happen. An operator reads them in that order, and the
 * order is why the panel is not one long grid of figures.
 */

function MetricTile({
  metric,
  count,
  active,
  tone = "neutral",
}: {
  metric: string;
  count: number;
  active: boolean;
  tone?: "neutral" | "good" | "warn" | "bad";
}) {
  const toneClass = {
    neutral: "text-ink",
    good: "text-emerald-600",
    warn: "text-amber-700",
    bad: "text-rose-600",
  }[tone];

  return (
    <Link
      href={`?metric=${metric}`}
      scroll={false}
      className={`group flex min-w-0 flex-col justify-between rounded-xl border px-3.5 py-3 transition-colors ${
        active
          ? "border-emerald-500/60 bg-emerald-500/10"
          : "border-zinc-800 bg-zinc-900 hover:border-emerald-500/50 hover:bg-emerald-500/5"
      }`}
    >
      <span className="truncate text-[11.5px] font-semibold uppercase tracking-[0.06em] text-zinc-500 group-hover:text-zinc-700">
        {count.toLocaleString("en-KE")}
      </span>
      <span className={`mt-1 truncate text-[13px] font-semibold ${toneClass}`}>
        {labelFor(metric)}
      </span>
    </Link>
  );
}

/** The metric's label, for the tile. */
function labelFor(key: string): string {
  return METRICS.find((m) => m.key === key)?.label ?? key;
}

function Group({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
          {title}
        </h3>
        <span className="text-[11.5px] text-zinc-500">{note}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {children}
      </div>
    </section>
  );
}

export interface SubscriberHealthProps {
  facts: SubscriberFacts[];
  sales: { packages: Array<{ at: Date; amountMinor: bigint }>; hotspot: Array<{ at: Date; amountMinor: bigint }> };
  activeMetric: SubscriberMetric;
  now: Date;
}

export function SubscriberHealth({
  facts,
  sales,
  activeMetric,
  now,
}: SubscriberHealthProps) {
  const count = (metric: SubscriberMetric) => countMetric(facts, metric, now);
  const isActive = (metric: SubscriberMetric) => activeMetric === metric;

  const groups = {
    state: METRICS.filter((m) => m.group === "state"),
    movement: METRICS.filter((m) => m.group === "movement"),
    money: METRICS.filter((m) => m.group === "money"),
    time: METRICS.filter((m) => m.group === "time"),
  };

  const tops = topLoginRequests(facts, 5);

  return (
    <div className="space-y-8">
      <Group
        title="Right now"
        note={`${count("all")} subscribers in the book`}
      >
        {groups.state.map((metric) => (
          <MetricTile
            key={metric.key}
            metric={metric.key}
            count={count(metric.key)}
            active={isActive(metric.key)}
            tone={
              metric.key === "connected_no_internet"
                ? "bad"
                : metric.key === "online"
                  ? "good"
                  : metric.key === "dormant"
                    ? "warn"
                    : "neutral"
            }
          />
        ))}
      </Group>

      <Group title="The book" note="How the subscriber list is moving">
        {groups.movement.map((metric) => (
          <MetricTile
            key={metric.key}
            metric={metric.key}
            count={count(metric.key)}
            active={isActive(metric.key)}
          />
        ))}
      </Group>

      <Group title="Money" note="Paid for, and not yet paid for">
        {groups.money.map((metric) => (
          <MetricTile
            key={metric.key}
            metric={metric.key}
            count={count(metric.key)}
            active={isActive(metric.key)}
            tone={metric.key === "expired" ? "warn" : "neutral"}
          />
        ))}
      </Group>

      <Group title="Coming up" note="What is about to happen">
        {groups.time.map((metric) => (
          <MetricTile
            key={metric.key}
            metric={metric.key}
            count={count(metric.key)}
            active={isActive(metric.key)}
            tone={
              metric.key === "expired_4_days" || metric.key === "expired_last_30_days"
                ? "bad"
                : metric.key === "expiring_today" || metric.key === "expiring_4_days"
                  ? "warn"
                  : "neutral"
            }
          />
        ))}
      </Group>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Registrations. */}
        <section className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
          <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
            Registrations
          </h3>
          <dl className="mt-3 divide-y divide-zinc-800">
            {SALES_WINDOWS.map((window) => (
              <div key={window.key} className="flex items-baseline justify-between gap-3 py-2">
                <dt className="text-[13px] text-zinc-400">{window.label}</dt>
                <dd className="text-[15px] font-semibold tabular text-zinc-100">
                  {registrationsInWindow(facts, window.key, now).toLocaleString("en-KE")}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Package sales. */}
        <section className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
          <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
            Package sales
          </h3>
          <dl className="mt-3 divide-y divide-zinc-800">
            {SALES_WINDOWS.map((window) => {
              const sold = salesInWindow(sales.packages, window.key, now);
              return (
                <div key={window.key} className="flex items-baseline justify-between gap-3 py-2">
                  <dt className="text-[13px] text-zinc-400">{window.label}</dt>
                  <dd className="text-[13px] tabular text-zinc-300">
                    {sold.count.toLocaleString("en-KE")} · {splitCurrency(formatMoney(sold.amountMinor))}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>

        {/* Hotspot sales. */}
        <section className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
          <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
            Hotspot sales
          </h3>
          <dl className="mt-3 divide-y divide-zinc-800">
            {SALES_WINDOWS.map((window) => {
              const sold = salesInWindow(sales.hotspot, window.key, now);
              return (
                <div key={window.key} className="flex items-baseline justify-between gap-3 py-2">
                  <dt className="text-[13px] text-zinc-400">{window.label}</dt>
                  <dd className="text-[13px] tabular text-zinc-300">
                    {sold.count.toLocaleString("en-KE")} · {splitCurrency(formatMoney(sold.amountMinor))}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      </div>

      {/* The busiest accounts. */}
      <section className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
          Max login requests
        </h3>
        <p className="mt-1 text-[12.5px] text-zinc-500">
          The accounts that have asked the platform to prove who they are most often.
        </p>
        <ol className="mt-3 divide-y divide-zinc-800">
          {tops.map(({ facts: subscriber, requests }) => (
            <li
              key={subscriber.id}
              className="flex items-center justify-between gap-3 py-2"
            >
              <span className="min-w-0 truncate text-[13px] text-zinc-200">
                {subscriber.name}
                <span className="ml-2 text-[11.5px] text-zinc-500">
                  {subscriber.accountNumber}
                </span>
              </span>
              <span className="text-[15px] font-semibold tabular text-zinc-100">
                {requests.toLocaleString("en-KE")}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
