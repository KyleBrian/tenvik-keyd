/**
 * The dashboard's analytics panels.
 *
 * WHY THIS FILE EXISTS
 *
 * The chart kit (components/charts.tsx) draws four shapes and the UI kit
 * (components/ui.tsx) draws the panels around them. Both are being reworked
 * at the same time as this page, so the shapes this page needs and the kit
 * does not have — a filled trend, a diverging bar, a distribution with
 * bands, a set of proportion tiles — live here rather than in the kit.
 *
 * The kit's rules are the rules here too:
 *
 *   * every chart has a value axis, in the same units as the figure
 *   * the axis is sized to its longest label
 *   * a category's name is never truncated
 *   * the figure is written on the chart whenever there is room for it
 *
 * COLOUR
 *
 * Every colour here is a token class — zinc, emerald, amber, rose — and
 * never a hex value. The console's palette is re-mapped underneath this
 * code: the same class names carry the light theme and the dark theme, and
 * a hardcoded colour is the one thing that does not follow the theme
 * through.
 *
 * TYPE
 *
 * Words are set in the sans face, at a size that can be read without
 * straining. Figures, identifiers and dates are set in the mono face,
 * because a column of numbers has to line up and a row of words does not.
 */

import {
  axisColumnWidth,
  axisTicks,
  niceCeiling,
  smoothPath,
} from "@/components/charts";

// ---------------------------------------------------------------------------
// The reading
// ---------------------------------------------------------------------------

/**
 * The one-line reading of the data.
 *
 * It is the highest-value thing on the page: an operator who reads one
 * sentence should know what happened, without reading a chart. So it is set
 * apart — a rule down the side, in the brand colour, with the sentence in
 * the muted text colour at a comfortable reading size.
 *
 * The sentence itself is computed in lib/analytics.ts, from the same rows
 * the charts are drawn from, so it cannot disagree with them.
 */
export function Reading({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-4 border-l-2 border-emerald-400/60 pl-3 text-[13px] leading-relaxed text-zinc-500">
      {children}
    </p>
  );
}

/**
 * A figure with its label.
 *
 * The label is a word, so it is set in the sans face. The figure is a
 * number, so it is set in the mono face with tabular figures — a column of
 * them has to line up.
 */
export function Figure({
  label,
  value,
  hint,
  tone = "neutral",
  size = "md",
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "neutral" | "good" | "warn" | "bad";
  size?: "sm" | "md" | "lg";
}) {
  const toneClass = {
    neutral: "text-zinc-100",
    good: "text-emerald-400",
    warn: "text-amber-500",
    bad: "text-rose-500",
  }[tone];

  // The figures are the loudest thing on a page, so they are the first
  // thing that has to give way on a small screen. A monospaced
  // "KES 37,000.00" at 36px does not fit a 390px phone — it either
  // overflows or forces the number to be cut.
  const valueClass = {
    sm: "text-base sm:text-lg",
    md: "text-xl sm:text-2xl",
    lg: "text-[26px] sm:text-3xl lg:text-4xl",
  }[size];

  // A money figure is split into its currency and its number.
  //
  // "KES 32,500.00" set entirely in the monospaced face has a full
  // monospace space in the middle of it, and at a headline size that space
  // is wider than the gap between two words of running text. It reads as a
  // hole in the figure. So the currency is set smaller and quieter, as the
  // unit it is, and the number stands on its own.
  const text = typeof value === "string" ? value : null;
  const money = text?.match(/^([A-Z]{2,3})\s+(.*)$/) ?? null;

  return (
    <div className="min-w-0">
      <div className="text-[12px] font-medium uppercase tracking-[0.1em] text-zinc-500">
        {label}
      </div>
      <div
        className={`mt-1.5 flex items-baseline gap-1.5 font-mono leading-none tabular ${valueClass} ${toneClass}`}
      >
        {money ? (
          <>
            <span className="text-[0.5em] font-medium uppercase tracking-[0.08em] text-zinc-500">
              {money[1]}
            </span>
            <span>{money[2]}</span>
          </>
        ) : (
          value
        )}
      </div>
      {hint ? (
        <div className="mt-1.5 text-[12.5px] leading-snug text-zinc-500">
          {hint}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A section heading.
 *
 * The dashboard is read in sections — the money, then the people, then the
 * network — and the headings are what tell the reader where they are.
 */
export function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 mt-8 text-[12px] font-semibold uppercase tracking-[0.16em] text-zinc-500 first:mt-0">
      {children}
    </h2>
  );
}

// ---------------------------------------------------------------------------
// The trend chart
// ---------------------------------------------------------------------------

export interface TrendSeries {
  key: string;
  label: string;
  /** The class that draws the line. */
  stroke: string;
  /** The class that fills under the line. */
  fill?: string;
  /** The class that draws the point on the line. */
  dot: string;
}

/**
 * A trend, over time.
 *
 * The same chart as the kit's line chart, with two changes:
 *
 *   1. The colours are token classes, so the trend follows the theme.
 *   2. The axis labels are set at a size a person can read, because an
 *      axis nobody can read is not an axis.
 *
 * The scale is the kit's scale — the same nice ceilings, the same ticks,
 * the same rule that a series which never goes below zero is drawn from
 * zero, because a line whose baseline is not zero exaggerates the
 * variation.
 */
export function TrendChart({
  data,
  series,
  height = 190,
  formatValue = (v: number) => String(v),
}: {
  data: Array<Record<string, string | number>>;
  series: TrendSeries[];
  height?: number;
  formatValue?: (v: number) => string;
}) {
  if (data.length === 0) {
    return (
      <div className="flex h-24 items-center justify-center text-[13px] text-zinc-500">
        Nothing to plot yet.
      </div>
    );
  }

  const plotHeight = height;
  const padTop = 10;
  const padBottom = 4;

  const allValues = data.flatMap((d) =>
    series.map((s) => Number(d[s.key] ?? 0)),
  );
  const rawMax = Math.max(...allValues, 0);
  const rawMin = Math.min(...allValues, 0);

  const min = rawMin < 0 ? rawMin : 0;
  const baseMax = rawMin < 0 ? rawMax : niceCeiling(rawMax);
  const ticks = axisTicks(baseMax);
  const max = rawMin < 0 ? baseMax : (ticks[ticks.length - 1] ?? baseMax);

  const range = max - min || 1;
  const baseline = plotHeight - padBottom;
  const usable = plotHeight - padTop - padBottom;
  const yFor = (v: number) => baseline - ((v - min) / range) * usable;

  const column = axisColumnWidth(ticks, formatValue) + 4;
  const xFor = (i: number) =>
    data.length > 1 ? (i / (data.length - 1)) * 100 : 50;

  return (
    <div className="w-full">
      <div className="flex gap-2">
        {/* The value axis. It is sized to its longest label, because a
            label that hangs off the left of the plot is how charts grow
            teeth. */}
        <div className="relative shrink-0" style={{ height: plotHeight, width: column }}>
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2 whitespace-nowrap font-mono text-[11px] leading-none text-zinc-500"
              style={{ top: yFor(tick) }}
            >
              {formatValue(tick)}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative">
            {/* The gridlines, drawn across the plot so a value can be read
                across to the axis instead of guessed from a height. */}
            <div aria-hidden className="pointer-events-none absolute inset-0">
              {ticks.map((tick) => (
                <div
                  key={tick}
                  className="absolute inset-x-0 h-px bg-zinc-800/70"
                  style={{ top: yFor(tick) }}
                />
              ))}
              {min < 0 ? (
                <div
                  className="absolute inset-x-0 h-px bg-zinc-600/60"
                  style={{ top: yFor(0) }}
                />
              ) : null}
            </div>

            <svg
              viewBox={`0 0 600 ${plotHeight}`}
              className="w-full"
              style={{ height: plotHeight }}
              role="img"
              aria-label="Trend chart"
              preserveAspectRatio="none"
            >
              {series.map((s) => {
                if (!s.fill) return null;
                const points = data.map((d, i) => {
                  const v = Number(d[s.key] ?? 0);
                  const x =
                    data.length > 1 ? (i / (data.length - 1)) * 600 : 0;
                  return { x, y: yFor(v) };
                });
                const area = `${smoothPath(points)} L600,${baseline} L0,${baseline} Z`;
                return (
                  <path key={`fill-${s.key}`} d={area} className={s.fill} />
                );
              })}

              {series.map((s) => {
                const points = data.map((d, i) => {
                  const v = Number(d[s.key] ?? 0);
                  const x =
                    data.length > 1 ? (i / (data.length - 1)) * 600 : 0;
                  return { x, y: yFor(v) };
                });
                return (
                  <path
                    key={`line-${s.key}`}
                    d={smoothPath(points)}
                    fill="none"
                    className={s.stroke}
                    strokeWidth={2.25}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </svg>

            {/* The points, in HTML, so they stay round. The SVG is
                stretched to fill the panel, so a circle drawn inside it
                would come out as an ellipse. */}
            <div className="absolute inset-0">
              {series.map((s) =>
                data.map((d, i) => {
                  const v = Number(d[s.key] ?? 0);
                  const isLast = i === data.length - 1;
                  const pointLabel = String(d.label ?? "");
                  return (
                    <span
                      key={`${s.key}-${i}`}
                      tabIndex={0}
                      role="img"
                      aria-label={pointLabel + ", " + s.label + ": " + formatValue(v)}
                      title={pointLabel + " — " + s.label + ": " + formatValue(v)}
                      className={`group absolute z-10 rounded-full ring-2 ring-zinc-900 outline-none transition-transform duration-150 hover:scale-150 focus-visible:scale-150 focus-visible:ring-2 focus-visible:ring-emerald-300 motion-reduce:transition-none ${s.dot}`}
                      style={{
                        left: `${xFor(i)}%`,
                        top: yFor(v),
                        width: isLast ? 10 : 7,
                        height: isLast ? 10 : 7,
                        marginLeft: isLast ? -5 : -3.5,
                        marginTop: isLast ? -5 : -3.5,
                      }}
                    >
                      <title>{`${s.label}: ${formatValue(v)}`}</title>
                    </span>
                  );
                }),
              )}
            </div>
          </div>

          {/* The labels under the axis. */}
          <div className="relative mt-1.5 h-[16px]">
            {data.map((d, i) => {
              if (data.length > 7 && i % 2 !== 0 && i !== data.length - 1) {
                return null;
              }
              return (
                <span
                  key={i}
                  className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-[11.5px] text-zinc-500"
                  style={{ left: `${xFor(i)}%` }}
                >
                  {String(d.label ?? "")}
                </span>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
            {series.map((s) => (
              <div key={s.key} className="flex items-center gap-2 text-[12px] text-zinc-500">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${s.dot}`} />
                {s.label}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The diverging bar
// ---------------------------------------------------------------------------

/**
 * Added against churned.
 *
 * A line chart with two series crossing zero is the wrong shape for two
 * counts that never mean the same thing: added is good, churned is bad,
 * and a reader should not have to look at the sign to know which is which.
 *
 * So the axis is in the middle and the two counts grow away from it — up
 * for the subscribers who joined, down for the ones who left. The shape
 * says which is which before the legend does.
 */
export function DivergingBars({
  data,
  height = 170,
  formatValue = (v: number) => String(v),
}: {
  data: Array<{ label: string; added: number; churned: number }>;
  height?: number;
  formatValue?: (v: number) => string;
}) {
  if (data.length === 0) {
    return (
      <div className="flex h-24 items-center justify-center text-[13px] text-zinc-500">
        Nothing to plot yet.
      </div>
    );
  }

  const max = niceCeiling(
    Math.max(
      ...data.map((d) => Math.max(d.added, d.churned)),
      1,
    ),
  );
  const half = height / 2;

  return (
    <div className="w-full">
      <div className="flex items-stretch gap-1">
        {data.map((d) => (
          <div
            key={d.label}
            tabIndex={0}
            role="img"
            aria-label={d.label + ": " + formatValue(d.added) + " joined, " + formatValue(d.churned) + " left"}
            title={d.label + " — " + formatValue(d.added) + " joined · " + formatValue(d.churned) + " left"}
            className="group flex min-w-0 flex-1 flex-col items-center rounded-md outline-none transition-colors hover:bg-white/[0.02] focus-visible:ring-2 focus-visible:ring-emerald-400/80"
          >
            <span className="font-mono text-[11px] tabular text-emerald-400">
              {d.added > 0 ? d.added : ""}
            </span>
            <div className="relative w-full" style={{ height: half - 18 }}>
              {/* The added bar grows up from the middle. */}
              <div
                className="absolute inset-x-0 bottom-0 rounded-t-[3px] bg-emerald-500"
                style={{ height: `${(d.added / max) * 100}%` }}
              />
            </div>
            <div className="relative h-px w-full bg-zinc-700/70" />
            <div className="relative w-full" style={{ height: half - 18 }}>
              {/* The churned bar grows down from it. */}
              <div
                className="absolute inset-x-0 top-0 rounded-b-[3px] bg-rose-500"
                style={{ height: `${(d.churned / max) * 100}%` }}
              />
            </div>
            <span className="font-mono text-[11px] tabular text-rose-500">
              {d.churned > 0 ? d.churned : ""}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-2 flex gap-1">
        {data.map((d) => (
          <div
            key={d.label}
            className="min-w-0 flex-1 truncate text-center text-[11.5px] text-zinc-500"
          >
            {d.label}
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
        <div className="flex items-center gap-2 text-[12px] text-zinc-500">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-emerald-500" />
          Joined
        </div>
        <div className="flex items-center gap-2 text-[12px] text-zinc-500">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-rose-500" />
          Left
        </div>
        <div className="text-[12px] text-zinc-500">
          Scale to {formatValue(max)}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The distribution
// ---------------------------------------------------------------------------

export interface MixSegment {
  label: string;
  value: number;
  /** The class that fills the segment. */
  className: string;
}

/**
 * A distribution, drawn as a strip.
 *
 * A strip puts the parts side by side, and a length is the one thing
 * people are good at comparing. So the reader sees "three quarters of the
 * book is paying" without reading a number.
 */
export function MixBar({
  segments,
  showLegend = true,
}: {
  segments: MixSegment[];
  showLegend?: boolean;
}) {
  const total = segments.reduce((s, d) => s + d.value, 0);

  if (total === 0) {
    return (
      <div className="flex h-24 items-center justify-center text-[13px] text-zinc-500">
        Nothing to distribute yet.
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex w-full overflow-hidden rounded-full bg-zinc-800/60">
        {segments
          .filter((s) => s.value > 0)
          .map((s) => (
            <div
              key={s.label}
              className={`h-3.5 ${s.className}`}
              style={{ width: `${(s.value / total) * 100}%` }}
              title={`${s.label}: ${s.value}`}
            />
          ))}
      </div>

      {showLegend ? (
        <dl className="mt-4 space-y-2">
          {segments.map((s) => (
            <div key={s.label} className="flex items-center gap-2.5">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${s.className}`} />
              <dt className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-500">
                {s.label}
              </dt>
              <dd className="shrink-0 font-mono text-[12.5px] tabular text-zinc-200">
                {s.value}
              </dd>
              <dd className="w-12 shrink-0 text-right font-mono text-[12px] tabular text-zinc-500">
                {Math.round((s.value / total) * 100)}%
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The proportion tiles
// ---------------------------------------------------------------------------

export interface ProportionTile {
  label: string;
  /** The headline figure. */
  value: React.ReactNode;
  /** The figure under it. */
  detail?: React.ReactNode;
  /** The share of the whole, as a percentage. */
  share: number;
  /** The class that fills the bar. */
  className: string;
}

/**
 * A set of tiles, one per part, each with its share of the whole.
 *
 * A tile is for a part with a NAME and a couple of figures. A bar is for
 * a part with one number and a long list of rivals, because then the
 * length is the comparison. Plans have names, so the plan mix is tiles and
 * the revenue by plan is bars.
 */
export function ProportionTiles({
  tiles,
  columns = 3,
}: {
  tiles: ProportionTile[];
  columns?: 2 | 3 | 4;
}) {
  const gridClass = {
    2: "sm:grid-cols-2",
    3: "sm:grid-cols-3",
    4: "sm:grid-cols-2 lg:grid-cols-4",
  }[columns];

  return (
    <div className={`grid gap-3 ${gridClass}`}>
      {tiles.map((tile) => (
        <div
          key={tile.label}
          className="min-w-0 rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-3"
        >
          <div className="truncate text-[12.5px] text-zinc-500">{tile.label}</div>
          <div className="mt-1.5 font-mono text-xl leading-none tabular text-zinc-100">
            {tile.value}
          </div>
          {tile.detail ? (
            <div className="mt-1.5 truncate text-[12px] text-zinc-500">
              {tile.detail}
            </div>
          ) : null}
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full rounded-full ${tile.className}`}
              style={{ width: `${Math.max(tile.share, tile.share > 0 ? 2 : 0)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The split rows
// ---------------------------------------------------------------------------

export interface SplitRow {
  label: string;
  value: number;
  /** The class that fills the bar. */
  className: string;
}

/**
 * A pair of proportions, one under the other.
 *
 * The connection mix is two questions asked at once — how people get on
 * the network, and what they are plugged into — and each of them has two
 * or three answers. A row per answer, with the length of the bar doing
 * the comparing, says both without a legend to decode.
 */
export function SplitRows({
  rows,
  total,
}: {
  rows: SplitRow[];
  total: number;
}) {
  if (total === 0) {
    return (
      <div className="flex h-16 items-center justify-center text-[13px] text-zinc-500">
        Nothing on the network yet.
      </div>
    );
  }

  return (
    <ul className="space-y-2.5">
      {rows.map((row) => (
        <li
          key={row.label}
          tabIndex={0}
          role="img"
          aria-label={row.label + ": " + row.value + " of " + total}
          title={row.label + ": " + row.value + " of " + total}
          className="flex items-center gap-3 rounded-md outline-none transition-colors hover:bg-white/[0.02] focus-visible:ring-2 focus-visible:ring-emerald-400/80"
        >
          <span className="w-32 shrink-0 truncate text-[12.5px] text-zinc-500">
            {row.label}
          </span>
          <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-zinc-800/70">
            <span
              className={`block h-full rounded-full ${row.className}`}
              style={{ width: `${(row.value / total) * 100}%` }}
            />
          </span>
          <span className="w-8 shrink-0 text-right font-mono text-[12.5px] tabular text-zinc-200">
            {row.value}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// The grouped column chart
// ---------------------------------------------------------------------------

export interface ColumnValue {
  value: number;
  /** The class that fills the column. */
  className: string;
}

export interface GroupedColumn {
  label: string;
  /** One column per value, side by side. */
  values: ColumnValue[];
}

export interface ChartLegendEntry {
  label: string;
  /** The class that fills the swatch. */
  className: string;
}

/**
 * Columns, side by side, with a colour that says how bad the band is.
 *
 * The distribution of data use is a count per band, and the bands have an
 * order: under the quarter of the cap is fine, over the cap is a phone
 * call. The colour says which band is which, so the reader finds the
 * important band without reading the labels.
 *
 * The same chart draws money: billed against collected is two columns for
 * each month, and the gap between them is the whole point of the panel.
 */
export function GroupedColumns({
  columns,
  legend,
  height = 150,
  formatValue = (v: number) => String(v),
}: {
  columns: GroupedColumn[];
  legend?: ChartLegendEntry[];
  height?: number;
  formatValue?: (v: number) => string;
}) {
  if (columns.length === 0) {
    return (
      <div className="flex h-24 items-center justify-center text-[13px] text-zinc-500">
        Nothing to plot yet.
      </div>
    );
  }

  const max = niceCeiling(
    Math.max(...columns.flatMap((c) => c.values.map((v) => v.value)), 1),
  );
  const plotHeight = height - 22;

  return (
    <div className="w-full">
      <div className="flex items-end gap-2" style={{ height: plotHeight }}>
        {columns.map((column) => (
          <div
            key={column.label}
            className="flex h-full min-w-0 flex-1 items-end justify-center gap-0.5"
          >
            {column.values.map((value, i) => {
              const barHeight = Math.max(
                value.value > 0 ? 3 : 0,
                (value.value / max) * plotHeight,
              );
              return (
                <div
                  key={`${column.label}-${i}`}
                  tabIndex={0}
                  role="img"
                  aria-label={column.label + ": " + formatValue(value.value)}
                  title={column.label + ": " + formatValue(value.value)}
                  className="group flex h-full min-w-0 flex-1 flex-col justify-end rounded-sm outline-none transition-transform duration-150 hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-emerald-400/80 motion-reduce:transition-none"
                >
                  <span className="mb-1 text-center font-mono text-[11px] tabular text-zinc-400">
                    {value.value > 0 ? formatValue(value.value) : ""}
                  </span>
                  <div
                    className={`w-full rounded-t-[3px] ${value.className}`}
                    style={{ height: barHeight }}
                  >
                    <span className="sr-only">
                      {column.label}: {formatValue(value.value)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="mt-2 flex gap-2">
        {columns.map((column) => (
          <div
            key={column.label}
            className="min-w-0 flex-1 text-center text-[11px] leading-tight text-zinc-500"
          >
            {column.label}
          </div>
        ))}
      </div>

      {legend && legend.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
          {legend.map((entry) => (
            <div
              key={entry.label}
              className="flex items-center gap-2 text-[12px] text-zinc-500"
            >
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-sm ${entry.className}`}
              />
              {entry.label}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The daily columns
// ---------------------------------------------------------------------------

export interface DayColumn {
  /** "2026-11-07" */
  day: string;
  /** A short label for the axis. */
  label: string;
  count: number;
}

/**
 * One column a day.
 *
 * The hotspot's recent sales, day by day. A number that says "three
 * vouchers this week" is a number to remember; a picture of three
 * redemptions on one afternoon is a picture of a Tuesday.
 */
export function DayColumns({
  days,
  height = 90,
}: {
  days: DayColumn[];
  height?: number;
}) {
  if (days.length === 0) {
    return (
      <div className="flex h-16 items-center justify-center text-[13px] text-zinc-500">
        No sales yet.
      </div>
    );
  }

  const max = Math.max(...days.map((d) => d.count), 1);
  const labelEvery = Math.max(1, Math.ceil(days.length / 7));

  return (
    <div className="w-full">
      <div className="flex items-end gap-1" style={{ height }}>
        {days.map((day) => (
          <div
            key={day.day}
            tabIndex={0}
            role="img"
            aria-label={day.day + ": " + day.count + " sales"}
            className="group flex h-full min-w-0 flex-1 items-end rounded-sm outline-none transition-transform duration-150 hover:scale-y-[1.03] focus-visible:ring-2 focus-visible:ring-emerald-400/80 motion-reduce:transition-none"
            title={`${day.day}: ${day.count} sales`}
          >
            <div
              className="w-full rounded-t-[2px] bg-emerald-500"
              style={{
                height: `${Math.max((day.count / max) * 100, day.count > 0 ? 6 : 2)}%`,
              }}
            />
          </div>
        ))}
      </div>

      <div className="mt-1.5 flex gap-1">
        {days.map((day, i) => (
          <div
            key={day.day}
            className="min-w-0 flex-1 truncate text-center text-[10.5px] text-zinc-500"
          >
            {i % labelEvery === 0 ? day.label : ""}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The cash meter
// ---------------------------------------------------------------------------

/**
 * The money that has landed against the money that has not.
 *
 * ONE BAR, TWO PARTS.
 *
 * The operator's question is a ratio — how much of what we billed has
 * arrived — and a ratio is one length split in two. The parts are the
 * brand colour and the attention colour, so the eye finds the outstanding
 * money without being told to.
 */
export function CashMeter({
  collected,
  outstanding,
  labels,
}: {
  collected: number;
  outstanding: number;
  labels: [string, string];
}) {
  const total = collected + outstanding;

  if (total === 0) {
    return (
      <div className="flex h-14 items-center justify-center text-[13px] text-zinc-500">
        Nothing has been billed yet.
      </div>
    );
  }

  const collectedShare = (collected / total) * 100;

  return (
    <div className="w-full">
      <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-zinc-800/60">
        <div
          className="h-full bg-emerald-500"
          style={{ width: `${collectedShare}%` }}
        />
        <div
          className="h-full bg-amber-500"
          style={{ width: `${100 - collectedShare}%` }}
        />
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-emerald-500" />
          <span className="text-[12.5px] text-zinc-500">{labels[0]}</span>
          <span className="font-mono text-[12.5px] tabular text-zinc-200">
            {collected.toLocaleString("en-KE")}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-amber-500" />
          <span className="text-[12.5px] text-zinc-500">{labels[1]}</span>
          <span className="font-mono text-[12.5px] tabular text-zinc-200">
            {outstanding.toLocaleString("en-KE")}
          </span>
        </div>
      </div>
    </div>
  );
}
