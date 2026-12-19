/**
 * UI kit.
 *
 * Deliberately small and internal rather than a large third-party component
 * library. One source of styling means the dashboard cannot drift into two
 * visual systems, and every control is one file away from being adjusted.
 *
 * THE CONSOLE IS A SHEET, NOT A GRID OF TILES
 *
 * Everything here is drawn with a hairline and a rule rather than with a
 * shadow and a floating card. A console is read like a statement: the eye
 * scans down a column of figures, and the lines are what make a column of
 * figures scannable. Shadows are for things that float above the page;
 * panels do not float, they sit on it.
 *
 * THE PANEL TITLE IS A LABEL, NOT A STATEMENT
 *
 * The headings used to be Archivo, condensed — the display face of the
 * marketing site, on a screen of figures. A condensed face at 15px reads
 * as an equipment label, and a label competes with the numbers it is
 * supposed to introduce. They are Figtree at 16/600 now: a section title,
 * at the weight a section title carries.
 *
 * The display face still has a job, and it is on the marketing site.
 */

import Link from "next/link";
import { Children, cloneElement, isValidElement, useId } from "react";
import { smoothPath } from "@/components/charts";

export function Card({
  title,
  description,
  action,
  children,
  className = "",
  tone = "plain",
  bodyClassName = "",
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /**
   * A hairline along the top edge. `plain` for ordinary panels, `accent` for
   * the one card on a screen that is the point of the screen, `attention` for
   * the ones that cost money.
   */
  tone?: "plain" | "accent" | "attention";
  bodyClassName?: string;
}) {
  return (
    /*
     * A SECTION, NOT A BOX.
     *
     * This used to be a rounded rectangle with a border and a white fill,
     * and a page of them read as a pile of Bootstrap cards: every thing on
     * the screen was the same shape, so the screen said nothing about
     * what mattered.
     *
     * So the panel lost its border, its fill and its corners, and what
     * is left is a RULE above it. The page is now a sheet of sections
     * divided by hairlines, which is what a console of figures should
     * look like — and the rule is the thing that tells the reader where
     * one thing ends and the next begins.
     *
     * The accent rule is still there for the one panel on a screen that
     * IS the screen, and the attention rule for the ones that cost
     * money.
     */
    <section className={`relative flex min-w-0 flex-col ${className}`}>
      {tone !== "plain" && (
        <span
          aria-hidden
          className={`absolute inset-x-0 top-0 h-px ${
            tone === "attention" ? "bg-copper/70" : "bg-emerald-400/60"
          }`}
        />
      )}
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-t border-zinc-800 pb-3 pt-4">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[16px] font-semibold leading-tight tracking-[-0.01em] text-zinc-100">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-1 text-[13px] leading-snug text-zinc-500">
                {description}
              </p>
            )}
          </div>
          {action}
        </header>
      )}
      <div
        className={`flex min-w-0 flex-1 flex-col ${bodyClassName}`}
      >
        {children}
      </div>
    </section>
  );
}

/**
 * A heading inside a page body.
 *
 * The console had one heading size for the same job at 14, 15, 16, 18, 19,
 * 20 and 24px, chosen per page. This is the one size: 16px, semibold, the
 * same as a panel title, because a section heading and a panel title are
 * the same rank of information. The page title above them is the display
 * face in PageHeader; the numbers below them are mono.
 */
export function SectionHeading({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h2
      className={`text-[16px] font-semibold leading-tight tracking-[-0.01em] text-zinc-50 ${className}`}
    >
      {children}
    </h2>
  );
}

/**
 * A row of figures, on one band.
 *
 * The four numbers at the top of the dashboard used to be four separate
 * cards with four separate borders, which reads as four unrelated
 * widgets. They are not unrelated — they are the same statement, so they
 * are set on one band with the rules between them drawn as hairlines, the
 * way a ledger sheet separates its columns.
 *
 * The rules are made with a one-pixel gap over a background the colour of
 * a rule, rather than with borders on every cell. That way the band is
 * seamless at every width, with no doubled lines at the edges and no
 * orphan border on the last cell of a row.
 */
export function StatStrip({
  stats,
  className = "",
}: {
  stats: Array<{
    label: string;
    value: string | number;
    hint?: string;
    tone?: "neutral" | "good" | "bad" | "warn";
  }>;
  className?: string;
}) {
  return (
    <div
      className={`grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-zinc-800 bg-zinc-800 lg:grid-cols-4 ${className}`}
    >
      {stats.map((stat) => {
        const toneClass = {
          neutral: "text-zinc-100",
          good: "text-emerald-400",
          bad: "text-rose-500",
          warn: "text-amber-500",
        }[stat.tone ?? "neutral"];

        return (
          <div key={stat.label} className="min-w-0 bg-zinc-900 px-5 py-4">
            {/* THE LABEL IS QUIET AND THE FIGURE IS THE HERO.
                The label is a word, so it is set in the sans at a size a
                person can read at arm's length. The figure below it is the
                thing the screen is about, and it is set at 30/500 so the
                eye lands on it first.

                The old console had these the other way round: the number
                in a small uppercase face and the label below it in a
                LARGER one, so the figure was smaller than the word
                describing it. */}
            <div className="truncate text-[13px] text-zinc-500">{stat.label}</div>
            <div
              className={`mt-1.5 flex items-baseline gap-1.5 text-[21px] font-medium leading-none tabular sm:text-[24px] lg:text-[27px] ${toneClass}`}
            >
              {splitCurrency(stat.value)}
            </div>
            {stat.hint && (
              <div className="mt-2 truncate text-[12px] text-zinc-500">{stat.hint}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A money figure, split into its currency and its number.
 *
 * "KES 17,849" set entirely in a monospaced face has a full monospace
 * space in the middle of it, and at a headline size that space is wider
 * than the gap between two words of running text. It reads as a hole in
 * the figure.
 *
 * So the currency is set smaller and quieter, as the unit it is, and the
 * number stands on its own. "KES 17K" becomes KES, small and grey, and
 * 17K, large — which is also how the figure is read out loud.
 */
export function splitCurrency(
  value: string | number,
): React.ReactNode {
  if (typeof value !== "string") return value;
  const match = value.match(/^([A-Z]{2,3})\s+(.*)$/);
  if (!match) return value;
  const [, currency, figure] = match;
  return (
    <>
      <span className="text-[12px] font-medium uppercase tracking-[0.08em] text-zinc-500">
        {currency}
      </span>
      <span>{figure}</span>
    </>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = "neutral",
  delta,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "neutral" | "good" | "bad" | "warn";
  /**
   * A change against the previous period. The arrow says which way the
   * number moved; `goodWhen` says whether that is good news, because a
   * fall in arrears is good news and a fall in revenue is not.
   */
  delta?: {
    value: string;
    direction: "up" | "down" | "flat";
    goodWhen?: "up" | "down";
  };
}) {
  const toneClass = {
    neutral: "text-zinc-100",
    good: "text-emerald-400",
    bad: "text-rose-500",
    warn: "text-amber-500",
  }[tone];

  return (
    <div className="min-w-0 rounded-panel border border-zinc-800 bg-zinc-900 px-4 py-3">
      <div className="truncate text-[13px] text-zinc-500">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className={`text-[21px] font-medium leading-none tabular sm:text-[24px] lg:text-[27px] ${toneClass}`}>{value}</span>
        {delta && <DeltaPill {...delta} />}
      </div>
      {hint && <div className="mt-1.5 truncate text-[12px] text-zinc-500">{hint}</div>}
    </div>
  );
}

/**
 * A change, drawn small.
 *
 * The arrow points in the direction the number moved. The colour points in
 * the direction that is good, which is not always the same way: more arrears
 * is an arrow up and a red pill.
 */
export function DeltaPill({
  value,
  direction,
  goodWhen = "up",
}: {
  value: string;
  direction: "up" | "down" | "flat";
  goodWhen?: "up" | "down";
}) {
  const arrow = { up: "↑", down: "↓", flat: "→" }[direction];
  const isGood = direction === "flat" ? null : direction === goodWhen;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
        isGood === null
          ? "bg-zinc-500/10 text-zinc-400"
          : isGood
            ? "bg-emerald-500/10 text-emerald-400"
            : "bg-rose-500/10 text-rose-500"
      }`}
    >
      <span aria-hidden>{arrow}</span>
      {value}
    </span>
  );
}

/**
 * The headline figure on a screen.
 *
 * Bigger than a Stat, because it is the one number the screen is about, and
 * given room for a trend line so the number is not read on its own.
 */
export function Kpi({
  label,
  value,
  hint,
  tone = "neutral",
  delta,
  trend,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "neutral" | "good" | "bad" | "warn";
  delta?: {
    value: string;
    direction: "up" | "down" | "flat";
    goodWhen?: "up" | "down";
  };
  trend?: number[];
}) {
  const toneClass = {
    neutral: "text-zinc-100",
    good: "text-emerald-400",
    bad: "text-rose-500",
    warn: "text-amber-500",
  }[tone];

  return (
    <div className="relative min-w-0 overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900 px-5 py-4">
      <span
        aria-hidden
        className={`absolute inset-x-0 top-0 h-px ${
          tone === "bad"
            ? "bg-rose-500/60"
            : tone === "warn"
              ? "bg-amber-500/60"
              : tone === "good"
                ? "bg-emerald-500/60"
                : "bg-zinc-700"
        }`}
      />
      <div className="truncate text-[13px] text-zinc-500">{label}</div>
      <div className="mt-1.5 flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            className={`font-medium leading-none tabular ${
              // The headline scales to the number rather than the number
              // being shortened to fit the tile. A money figure that
              // wraps across two lines in a four-up row is worse than one
              // that is a size smaller, and rounding it to "KES 17K"
              // would hide the difference between two numbers the
              // operator is comparing.
              typeof value === "string" && value.length > 11
                ? "text-[19px] sm:text-[21px]"
                : "text-[21px] sm:text-[24px] lg:text-[26px]"
            } ${toneClass}`}
          >
            {value}
          </span>
          {delta && <DeltaPill {...delta} />}
        </div>
        {trend && trend.length > 1 && <Sparkline points={trend} />}
      </div>
      {hint && <div className="mt-2 text-[12px] text-zinc-500">{hint}</div>}
    </div>
  );
}

/**
 * A trend line, small enough to sit beside a number.
 *
 * Drawn from the values themselves, so it is honest by construction: there
 * is no second series to disagree with the headline figure.
 */
export function Sparkline({
  points,
  className = "",
  tone = "emerald",
}: {
  points: number[];
  className?: string;
  tone?: "emerald" | "amber" | "rose" | "zinc";
}) {
  const stroke = {
    emerald: "#0E5A46",
    amber: "#C4703F",
    rose: "#B0413E",
    zinc: "#7A8797",
  }[tone];

  const gradientId = useId().replace(/:/g, "");

  if (points.length < 2) return null;

  const width = 88;
  const height = 28;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;

  const coordinates = points.map((point, index) => ({
    x: (index / (points.length - 1)) * width,
    y: height - ((point - min) / span) * (height - 4) - 2,
  }));
  const path = smoothPath(coordinates);
  const area = `${path} L${width} ${height} L0 ${height} Z`;
  const last = coordinates[coordinates.length - 1]!;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={`overflow-visible ${className}`}
      aria-hidden
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.2" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={last.x} cy={last.y} r="2.2" fill={stroke} />
    </svg>
  );
}

const BADGE_TONES: Record<string, string> = {
  active: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  success: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  paid: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  resolved: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  applied: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  working: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  unused: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  pending: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  reminder: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  escalate: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  drifted: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  grace: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  open: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  in_progress: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  trial: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  suspended: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  failed: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  expired: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  terminated: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  overdue: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  cancelled: "bg-zinc-500/10 text-zinc-500 border-zinc-500/20",
  reversed: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  write_off: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  waived: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  suspend: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  unknown: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  admin: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  manager: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  technician: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  accountant: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  viewer: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",

  // The router states. Offline is deliberately loud: an unreachable
  // router is still a registered router, and the operator needs to see
  // that it is not answering rather than have it vanish from the list.
  online: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",

  // The two ways a customer connects. They are different products with
  // different money behind them, so they are told apart at a glance.
  pppoe: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  hotspot: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  offline: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  degraded: "bg-amber-500/10 text-amber-500 border-amber-500/20",
};

export function Badge({ value, children }: { value: string; children?: React.ReactNode }) {
  const tone = BADGE_TONES[value] ?? "bg-zinc-500/10 text-zinc-400 border-zinc-500/20";
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${tone}`}
    >
      {children ?? value.replace(/_/g, " ")}
    </span>
  );
}

/**
 * The breakpoint below which a column is hidden.
 *
 * "md" means: hidden on a phone, shown from the medium breakpoint up.
 */
export type HideBelow = "sm" | "md" | "lg" | "xl";

const HIDE_BELOW: Record<HideBelow, string> = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
  xl: "hidden xl:table-cell",
};

export function Table({
  headers,
  columns,
  children,
  empty,
}: {
  headers: string[];
  /**
   * Optional per-column rules.
   *
   * `align: "right"` and `numeric: true` are what make a column of
   * amounts scannable DOWN rather than across, and putting the rule in
   * the kit means no page can forget it.
   *
   * `hideBelow` takes a column away on a narrow screen.
   */
  columns?: Array<{
    align?: "left" | "right";
    numeric?: boolean;
    hideBelow?: HideBelow;
  }>;
  children: React.ReactNode;
  empty?: string;
}) {
  const alignOf = (index: number) => columns?.[index]?.align ?? "left";
  const hideOf = (index: number) => {
    const below = columns?.[index]?.hideBelow;
    return below ? HIDE_BELOW[below] : "";
  };

  /**
   * THE HEADER AND THE BODY HAVE TO AGREE.
   *
   * A column that is hidden on a phone used to be hidden by a class on
   * the CELL only. The table still printed its heading, so the reader
   * got a row of headings that did not line up with the row underneath —
   * "Phone" and "Site" printed over a body that had neither.
   *
   * So the rule is applied here, once, to the heading AND to the cell.
   * A page cannot get it half right, because the page no longer holds
   * the rule.
   *
   * A row whose cell count does not match the header count is left
   * alone: that is a table with a conditional column, and guessing which
   * cell is which would hide the wrong one.
   */
  const rows = Children.map(children, (row) => {
    if (!isValidElement(row)) return row;

    const rowChildren = (row.props as { children?: React.ReactNode }).children;
    if (Children.count(rowChildren) !== headers.length) return row;

    const cells = Children.map(rowChildren, (cell, index) => {
      if (!isValidElement(cell)) return cell;

      const props = cell.props as { className?: string };
      const extra = [
        hideOf(index),
        alignOf(index) === "right" ? "text-right" : "",
      ]
        .filter(Boolean)
        .join(" ");
      if (!extra) return cell;

      return cloneElement(
        cell as React.ReactElement<{ className?: string }>,
        { className: [props.className, extra].filter(Boolean).join(" ") },
      );
    });

    return cloneElement(
      row as React.ReactElement<{ children?: React.ReactNode }>,
      { children: cells },
    );
  });

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-800 text-left">
            {headers.map((h, i) => (
              <th
                key={h}
                scope="col"
                className={`px-3 py-2 text-[12px] font-medium text-zinc-500 ${
                  alignOf(i) === "right" ? "text-right" : "text-left"
                } ${hideOf(i)}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/70">{rows}</tbody>
      </table>
      {empty ? <EmptyState message={empty} /> : null}
    </div>
  );
}

/**
 * Nothing here yet.
 *
 * An empty panel used to be a line of grey text in the middle of a large
 * void, which looked like the page had failed to load rather than like a
 * deliberate answer. The short rule above the message is the mark: it says
 * "nothing on this line", the way a ruled sheet says it.
 *
 * The message is also given a measure, so a long sentence wraps into two
 * readable lines instead of one very long one across the panel.
 */
export function EmptyState({
  message,
  action,
}: {
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-2 py-10 text-center">
      <span aria-hidden className="h-px w-10 bg-zinc-700" />
      <p className="max-w-[46ch] text-[13px] leading-relaxed text-zinc-500">
        {message}
      </p>
      {action}
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
}) {
  const variants = {
    // FLAT, NOT A GRADIENT.
    //
    // The gradient was the marketing site's one loud moment. In the
    // console green is the accent on the action a screen is asking for,
    // and a gradient on every primary button turns the product into a
    // toy.
    primary: "bg-emerald-500 text-white hover:bg-emerald-600",
    // A secondary button is a white surface with a hairline. It used to
    // be a grey fill, which on a white card read as a disabled control.
    secondary:
      "bg-zinc-900 text-zinc-200 border border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800/40",
    // Danger is an OUTLINE, not a red fill. The destructive action is
    // rare and it must not shout until the reader has decided to press
    // it.
    danger:
      "bg-transparent text-rose-600 border border-rose-500/40 hover:bg-rose-500/10 hover:border-rose-500/70",
    ghost: "text-zinc-500 hover:text-zinc-100 hover:bg-zinc-800/50",
  };
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-panel px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Input({
  label,
  name,
  type = "text",
  defaultValue,
  value,
  onChange,
  placeholder,
  required,
  hint,
  list,
  className = "",
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
  /**
   * A controlled input. The form on the settings pages is a plain form and
   * leaves the value to the browser; a screen that fills a field in from
   * what it just read off a router needs to hold the value itself.
   */
  value?: string;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  required?: boolean;
  hint?: string;
  /** The id of a <datalist> offering suggestions for this field. */
  list?: string;
  className?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-zinc-500">{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
        list={list}
        className={`w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60 ${className}`}
      />
      {hint && <span className="mt-1.5 block text-[12px] text-zinc-500">{hint}</span>}
    </label>
  );
}

export function Select({
  label,
  name,
  options,
  defaultValue,
  value,
  onChange,
  required,
  hint,
  className = "",
}: {
  label: string;
  name: string;
  options: Array<{ value: string; label: string }>;
  defaultValue?: string;
  /** A controlled select, for a screen that changes the list it offers. */
  value?: string;
  onChange?: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  required?: boolean;
  hint?: string;
  className?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-zinc-500">{label}</span>
      <select
        name={name}
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onChange={onChange}
        required={required}
        className={`w-full rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-500/60 ${className}`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <span className="mt-1.5 block text-[12px] text-zinc-500">{hint}</span>}
    </label>
  );
}

/**
 * A multi-line field.
 *
 * The SMS and email templates are multi-line — they carry a line break on
 * purpose, because the message the customer reads has a greeting in it.
 * A single-line input cannot hold that, and a customer service template
 * squeezed onto one line reads like a machine wrote it.
 */
export function Textarea({
  label,
  name,
  defaultValue,
  value,
  onChange,
  rows = 4,
  placeholder,
  hint,
  className = "",
}: {
  label: string;
  name: string;
  defaultValue?: string;
  value?: string;
  onChange?: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
  rows?: number;
  placeholder?: string;
  hint?: string;
  className?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-zinc-500">{label}</span>
      <textarea
        name={name}
        rows={rows}
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className={`w-full resize-y rounded-panel border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60 ${className}`}
      />
      {hint && <span className="mt-1.5 block text-[12px] text-zinc-500">{hint}</span>}
    </label>
  );
}

export function PageHeader({
  title,
  description,
  action,
  eyebrow,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3 pb-2">
      <div className="min-w-0">
        {eyebrow && (
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-[.2em] text-emerald-400">
            {eyebrow}
          </div>
        )}
        <h1 className="text-[13px] font-medium text-zinc-500">
          {title}
        </h1>
        {description && (
          <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-500">
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </header>
  );
}

export function NavLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`relative block rounded-lg px-3 py-1.5 text-[13.5px] transition-colors ${
        active
          ? "bg-emerald-500/10 font-semibold text-emerald-400"
          : "text-zinc-500 hover:bg-zinc-800/50 hover:text-zinc-100"
      }`}
    >
      {children}
    </Link>
  );
}
