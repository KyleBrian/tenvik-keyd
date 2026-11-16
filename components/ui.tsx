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
 * THE PANEL TITLE IS SET IN THE PRODUCT'S OWN FACE
 *
 * The headings are Archivo, condensed — the same face as the marketing
 * site, on the same product. A prospect who has read the website and then
 * opens the console should feel the same company, not two.
 */

import Link from "next/link";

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
    <section
      className={`relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-900/40 ${className}`}
    >
      {tone !== "plain" && (
        <span
          aria-hidden
          className={`absolute inset-x-0 top-0 h-px ${
            tone === "attention" ? "bg-copper/70" : "bg-emerald-400/60"
          }`}
        />
      )}
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-zinc-800/70 px-5 py-3">
          <div className="min-w-0">
            {title && (
              <h2 className="font-display text-[15px] font-semibold leading-tight tracking-tight text-zinc-100">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-1 text-[12px] leading-snug text-zinc-500">
                {description}
              </p>
            )}
          </div>
          {action}
        </header>
      )}
      <div
        className={`flex min-w-0 flex-1 flex-col px-5 py-4 ${bodyClassName}`}
      >
        {children}
      </div>
    </section>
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
      className={`grid gap-px overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-800/70 sm:grid-cols-2 lg:grid-cols-4 ${className}`}
    >
      {stats.map((stat) => {
        const toneClass = {
          neutral: "text-zinc-50",
          good: "text-emerald-400",
          bad: "text-rose-400",
          warn: "text-amber-400",
        }[stat.tone ?? "neutral"];

        return (
          <div key={stat.label} className="min-w-0 bg-zinc-900/70 px-5 py-4">
            {/* The label is a word, so it is set in the sans face at a
                size a person can read at arm's length. The old console set
                its labels in a monospaced face at ten pixels, which is the
                voice of a terminal rather than of a business — and the
                people using this are people, in an office, showing the
                screen to somebody else. */}
            <div className="truncate text-[11.5px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
              {stat.label}
            </div>
            <div
              className={`mt-2 flex items-baseline gap-1.5 text-[26px] font-semibold leading-none tabular ${toneClass}`}
            >
              {splitCurrency(stat.value)}
            </div>
            {stat.hint && (
              <div className="mt-2 truncate text-[11.5px] text-zinc-500">
                {stat.hint}
              </div>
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
    bad: "text-rose-400",
    warn: "text-amber-400",
  }[tone];

  return (
    <div className="min-w-0 rounded-xl border border-zinc-800/80 bg-zinc-900/40 px-4 py-3">
      <div className="truncate text-[11.5px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
        {label}
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className={`text-[21px] font-semibold tabular ${toneClass}`}>{value}</span>
        {delta && <DeltaPill {...delta} />}
      </div>
      {hint && <div className="mt-1 truncate text-[11px] text-zinc-500">{hint}</div>}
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
            : "bg-rose-500/10 text-rose-400"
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
    neutral: "text-zinc-50",
    good: "text-emerald-400",
    bad: "text-rose-400",
    warn: "text-amber-400",
  }[tone];

  return (
    <div className="relative min-w-0 overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-5 py-4">
      <span
        aria-hidden
        className={`absolute inset-x-0 top-0 h-px ${
          tone === "bad"
            ? "bg-rose-400/60"
            : tone === "warn"
              ? "bg-amber-400/60"
              : tone === "good"
                ? "bg-emerald-400/60"
                : "bg-zinc-700"
        }`}
      />
      <div className="truncate text-[11.5px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
        {label}
      </div>
      <div className="mt-2 flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            className={`font-semibold leading-none tabular ${
              // The headline scales to the number rather than the number
              // being shortened to fit the tile. A money figure that
              // wraps across two lines in a four-up row is worse than one
              // that is a size smaller, and rounding it to "KES 17K"
              // would hide the difference between two numbers the
              // operator is comparing.
              typeof value === "string" && value.length > 11
                ? "text-2xl"
                : "text-3xl"
            } ${toneClass}`}
          >
            {value}
          </span>
          {delta && <DeltaPill {...delta} />}
        </div>
        {trend && trend.length > 1 && <Sparkline points={trend} />}
      </div>
      {hint && <div className="mt-2 text-[11px] text-zinc-500">{hint}</div>}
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
    emerald: "#2E9E82",
    amber: "#D98B5A",
    rose: "#E06865",
    zinc: "#8A97A6",
  }[tone];

  if (points.length < 2) return null;

  const width = 88;
  const height = 28;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;

  const path = points
    .map((point, index) => {
      const x = (index / (points.length - 1)) * width;
      const y = height - ((point - min) / span) * (height - 4) - 2;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={`overflow-visible ${className}`}
      aria-hidden
    >
      <path d={path} fill="none" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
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
  pending: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  reminder: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  escalate: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  drifted: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  grace: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  open: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  in_progress: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  trial: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  suspended: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  failed: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  expired: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  terminated: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  overdue: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  cancelled: "bg-zinc-500/10 text-zinc-500 border-zinc-500/20",
  reversed: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  write_off: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  waived: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  suspend: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  unknown: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  admin: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  manager: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  technician: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  accountant: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  viewer: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",

  // The router states. Offline is deliberately loud: an unreachable
  // router is still a registered router, and the operator needs to see
  // that it is not answering rather than have it vanish from the list.
  online: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",

  // The two ways a customer connects. They are different products with
  // different money behind them, so they are told apart at a glance.
  pppoe: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  hotspot: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  offline: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  degraded: "bg-amber-500/10 text-amber-400 border-amber-500/20",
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

export function Table({
  headers,
  children,
  empty,
}: {
  headers: string[];
  children: React.ReactNode;
  empty?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-800 text-left text-[11.5px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
            {headers.map((h) => (
              <th key={h} className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/70">{children}</tbody>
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
    primary: "brand-gradient text-white hover:brightness-110",
    secondary: "bg-zinc-800 text-zinc-200 hover:bg-zinc-700",
    danger: "bg-rose-600 text-white hover:bg-rose-500",
    ghost: "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800",
  };
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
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
  className?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-400">{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
        className={`w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60 ${className}`}
      />
      {hint && <span className="mt-1 block text-[11px] text-zinc-500">{hint}</span>}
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
      <span className="mb-1 block text-xs font-medium text-zinc-400">{label}</span>
      <select
        name={name}
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onChange={onChange}
        required={required}
        className={`w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-600/60 ${className}`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <span className="mt-1 block text-[11px] text-zinc-500">{hint}</span>}
    </label>
  );
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="font-display text-[26px] font-semibold leading-none tracking-tight text-zinc-50">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-zinc-500">{description}</p>
        )}
      </div>
      {action}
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
      className={`relative block rounded-lg px-3 py-1 text-sm transition-colors ${
        active
          ? "bg-zinc-800/70 font-medium text-zinc-50"
          : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-100"
      }`}
    >
      {children}
    </Link>
  );
}
