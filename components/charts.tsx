/**
 * Charts.
 *
 * Hand-rolled SVG rather than a charting library. The shapes needed here are
 * a bar chart, a line chart and a donut — all trivial in SVG — and this way
 * there is no client-side charting bundle, the charts render on the server,
 * and the styling stays consistent with the rest of the UI kit.
 *
 * THE VALUE AXIS
 *
 * Every chart here has one. That is not a decoration.
 *
 * A line chart that labels the months and never says what the numbers
 * ARE cannot be read. The reader has to find the peak, work out which
 * month it was in, and guess the magnitude — and a chart that requires
 * guessing is a chart that is not doing its job. It was the single
 * biggest readability gap in this console.
 *
 * So both the bar chart and the line chart draw a value axis with the
 * scale's endpoints labelled, and the labels use the same formatter the
 * caller's tooltip uses. If the tooltip says "KES 1.2M", the axis says
 * "KES 1.2M" — a chart whose axis and tooltip disagree is worse than a
 * chart with no axis at all.
 *
 * THE AXIS IS READ, NOT SEEN
 *
 * The axis labels are faint on purpose. They are there to be read once
 * and then ignored; they must not compete with the data.
 */

// ---------------------------------------------------------------------------
// The scale
// ---------------------------------------------------------------------------

/**
 * A "nice" axis maximum.
 *
 * The largest tick on a chart is usually a round number — 100, 500,
 * 1,000 — so the reader can do arithmetic against it without counting
 * gridlines. A maximum of 873 because that is the highest value in the
 * data set makes the chart harder to read, not easier.
 *
 * The steps are the 1-2-5 sequence: 1, 2, 5, 10, 20, 50, 100, 200, 500.
 * They are the numbers people already have in their heads.
 */
export function niceCeiling(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;

  const exponent = Math.floor(Math.log10(value));
  const magnitude = Math.pow(10, exponent);
  const fraction = value / magnitude;

  let nice: number;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 5) nice = 5;
  else nice = 10;

  return nice * magnitude;
}

/**
 * The axis ticks for a scale from zero to a maximum.
 *
 * Four ticks is enough to read a value off a chart and few enough that
 * they do not become a grid. The zero is always included, because a bar
 * chart with no visible zero has no baseline.
 */
export function axisTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];

  const step = max / (count - 1);
  return Array.from({ length: count }, (_, index) =>
    Math.round(step * index * 1000) / 1000,
  );
}

// ---------------------------------------------------------------------------
// The bar chart
// ---------------------------------------------------------------------------

export function BarChart({
  data,
  height = 160,
  valueKey = "value",
  labelKey = "label",
  formatValue = (v: number) => String(v),
  axisWidth = 52,
}: {
  data: Array<Record<string, string | number>>;
  height?: number;
  valueKey?: string;
  labelKey?: string;
  formatValue?: (v: number) => string;
  /** How much room the value axis takes on the left. */
  axisWidth?: number;
}) {
  if (data.length === 0) {
    return <div className="py-8 text-center text-xs text-zinc-500">No data</div>;
  }

  const max = niceCeiling(
    Math.max(...data.map((d) => Number(d[valueKey] ?? 0)), 0),
  );

  // The plot area leaves room for the axis on the left and the labels
  // underneath.
  const plotHeight = height - 24;
  const ticks = axisTicks(max);

  return (
    <div className="w-full">
      <div className="flex gap-2">
        {/* The value axis. */}
        <div
          className="relative shrink-0"
          style={{ height, width: axisWidth }}
          aria-hidden="true"
        >
          {ticks.map((tick) => {
            const fromTop = plotHeight - (tick / max) * plotHeight;
            return (
              <span
                key={tick}
                className="absolute right-0 -translate-y-1/2 font-mono text-[10px] leading-none text-zinc-500"
                style={{ top: fromTop }}
              >
                {formatValue(tick)}
              </span>
            );
          })}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-end gap-1" style={{ height }}>
            {data.map((d, i) => {
              const v = Number(d[valueKey] ?? 0);
              const h = Math.max(2, (v / max) * plotHeight);
              return (
                <div
                  key={i}
                  className="group relative flex flex-1 flex-col items-center justify-end"
                >
                  <div
                    className="w-full rounded-t bg-emerald-600/70 transition-colors group-hover:bg-emerald-500"
                    style={{ height: h }}
                  />
                  <div className="absolute -top-6 hidden whitespace-nowrap rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-200 group-hover:block">
                    {formatValue(v)}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-2 flex gap-1">
            {data.map((d, i) => (
              <div
                key={i}
                className="flex-1 truncate text-center text-[10px] text-zinc-500"
              >
                {String(d[labelKey] ?? "")}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The line chart
// ---------------------------------------------------------------------------

export function LineChart({
  data,
  height = 160,
  labelKey = "label",
  series,
  formatValue = (v: number) => String(v),
  axisWidth = 52,
}: {
  data: Array<Record<string, string | number>>;
  height?: number;
  labelKey?: string;
  series: Array<{ key: string; color: string; label: string }>;
  formatValue?: (v: number) => string;
  /** How much room the value axis takes on the left. */
  axisWidth?: number;
}) {
  if (data.length === 0) {
    return <div className="py-8 text-center text-xs text-zinc-500">No data</div>;
  }

  // The plot is drawn in SVG, and the axis is drawn beside it in HTML.
  // The two are kept aligned by giving the SVG the same height and by
  // computing both from the same scale.
  const plotHeight = height;
  const padTop = 8;
  const padBottom = 4;

  const allValues = data.flatMap((d) =>
    series.map((s) => Number(d[s.key] ?? 0)),
  );
  const rawMax = Math.max(...allValues, 0);
  const rawMin = Math.min(...allValues, 0);

  // A series that never goes below zero is scaled from zero, because a
  // line chart whose baseline is not zero exaggerates the variation.
  // A series that does go below zero keeps its real minimum.
  const max = rawMin < 0 ? rawMax : niceCeiling(rawMax);
  const min = rawMin < 0 ? rawMin : 0;

  const range = max - min || 1;

  const ticks = axisTicks(max);
  const yFor = (v: number) =>
    padTop + (plotHeight - padTop - padBottom) - ((v - min) / range) * (plotHeight - padTop - padBottom);

  return (
    <div className="w-full">
      <div className="flex gap-2">
        {/* The value axis. */}
        <div
          className="relative shrink-0"
          style={{ height: plotHeight, width: axisWidth }}
          aria-hidden="true"
        >
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2 font-mono text-[10px] leading-none text-zinc-500"
              style={{ top: yFor(tick) }}
            >
              {formatValue(tick)}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <svg
            viewBox={`0 0 600 ${plotHeight}`}
            className="w-full"
            style={{ height: plotHeight }}
            role="img"
            aria-label="Trend chart"
            preserveAspectRatio="none"
          >
            {/* The zero line, when the scale crosses zero. */}
            {min < 0 ? (
              <line
                x1={0}
                y1={yFor(0)}
                x2={600}
                y2={yFor(0)}
                stroke="#232B36"
                strokeWidth={1}
              />
            ) : null}

            {/* The gridlines, so a value can be read across to the axis
                rather than guessed from the point's height. */}
            {ticks.map((tick) => (
              <line
                key={tick}
                x1={0}
                y1={yFor(tick)}
                x2={600}
                y2={yFor(tick)}
                stroke="#1B222C"
                strokeWidth={1}
              />
            ))}

            {series.map((s) => {
              const points = data
                .map((d, i) => {
                  const v = Number(d[s.key] ?? 0);
                  const x =
                    data.length > 1 ? (i / (data.length - 1)) * 600 : 0;
                  return `${x.toFixed(1)},${yFor(v).toFixed(1)}`;
                })
                .join(" ");

              return (
                <polyline
                  key={s.key}
                  points={points}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {series.map((s) =>
              data.map((d, i) => {
                const v = Number(d[s.key] ?? 0);
                const x =
                  data.length > 1 ? (i / (data.length - 1)) * 600 : 0;
                return (
                  <circle
                    key={`${s.key}-${i}`}
                    cx={x}
                    cy={yFor(v)}
                    r={2.5}
                    fill={s.color}
                    vectorEffect="non-scaling-stroke"
                  >
                    <title>{`${s.label}: ${formatValue(v)}`}</title>
                  </circle>
                );
              }),
            )}
          </svg>

          <div className="mt-1 flex">
            {data.map((d, i) => (
              <div
                key={i}
                className="flex-1 truncate text-center text-[10px] text-zinc-500"
              >
                {String(d[labelKey] ?? "")}
              </div>
            ))}
          </div>

          <div className="mt-2 flex flex-wrap gap-4">
            {series.map((s) => (
              <div
                key={s.key}
                className="flex items-center gap-1.5 text-[11px] text-zinc-400"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                {s.label}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DonutChart({
  data,
  size = 150,
}: {
  data: Array<{ label: string; value: number; color: string }>;
  size?: number;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) {
    return <div className="py-8 text-center text-xs text-zinc-500">No data</div>;
  }

  const radius = size / 2 - 8;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex items-center gap-5">
      <svg width={size} height={size} role="img" aria-label="Distribution chart">
        <g transform={`translate(${size / 2},${size / 2}) rotate(-90)`}>
          <circle
            r={radius}
            fill="none"
            stroke="#131820"
            strokeWidth={14}
          />
          {data.map((d) => {
            const fraction = d.value / total;
            const dash = fraction * circumference;
            const el = (
              <circle
                key={d.label}
                r={radius}
                fill="none"
                stroke={d.color}
                strokeWidth={14}
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
              >
                <title>{`${d.label}: ${d.value}`}</title>
              </circle>
            );
            offset += dash;
            return el;
          })}
        </g>
      </svg>
      <div className="space-y-1.5">
        {data.map((d) => (
          <div key={d.label} className="flex items-center gap-2 text-[11px]">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: d.color }}
            />
            <span className="text-zinc-400">{d.label}</span>
            <span className="font-mono text-zinc-300">{d.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
