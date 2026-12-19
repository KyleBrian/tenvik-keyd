/**
 * Charts.
 *
 * Hand-rolled SVG rather than a charting library. The shapes needed here are
 * a bar chart, a line chart, a distribution strip — all trivial in SVG — and
 * this way there is no client-side charting bundle, the charts render on the
 * server, and the styling stays consistent with the rest of the UI kit.
 *
 * WHAT THESE ARE NOT
 *
 * They are not the shapes a charting library draws by default. A library
 * draws a rounded rectangle on a grid with a legend underneath, and it looks
 * the way every dashboard in the world looks. These are drawn the way an
 * accountant would read them: a ruled sheet, a visible baseline, the figure
 * written on the bar, and the category named in full.
 *
 * THE FOUR RULES
 *
 *   1. Every chart has a value axis, and the axis is labelled in the same
 *      units as the tooltip. "KES 10,000" on the axis and "KES 10,000" in
 *      the tooltip. A chart whose axis and tooltip disagree is worse than a
 *      chart with no axis.
 *
 *   2. The axis is sized to its longest label. A fixed width means a label
 *      like "KES 10,000" hangs off the left of the plot and out of the
 *      panel, which is how charts grow teeth.
 *
 *   3. A category's name is never truncated. When the names are long — plan
 *      names, action names, ageing buckets — the bars go horizontal and the
 *      name is written down the side where there is room for it.
 *
 *   4. A bar with a number on it is better than a bar that needs a mouse.
 *      The figure is written above the bar whenever there is room for it,
 *      and the tooltip is the confirmation rather than the source.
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
 * These are the numbers people already have in their heads.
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

  // A whole scale gets whole steps.
  //
  // Dividing 20 into four gives 6.667 and 13.333, and an axis that says
  // "13.333 subscribers" is an axis that does not understand its own data.
  // The step is rounded up to the next 1, 2, 5 or 10, so the numbers on the
  // axis are numbers a reader recognises: 0, 10, 20.
  if (Number.isInteger(max)) {
    const step = niceStep(max / (count - 1));
    const ticks: number[] = [];
    for (let value = 0; value <= max; value += step) ticks.push(value);
    const last = ticks[ticks.length - 1] ?? max;
    if (last < max) ticks.push(last + step);
    return ticks;
  }

  const step = max / (count - 1);
  return Array.from({ length: count }, (_, index) =>
    Math.round(step * index * 1000) / 1000,
  );
}

/**
 * Which points get a label under the axis.
 *
 * At most eight, evenly spaced, and the last one always. The last label
 * is kept because "today" is the point the reader is looking for, and the
 * label before it is dropped when it would sit on top of it.
 */
export function axisLabels(count: number, max = 8): number[] {
  if (count <= 0) return [];
  if (count <= max) return Array.from({ length: count }, (_, i) => i);

  const every = Math.ceil(count / max);
  const shown: number[] = [];
  for (let i = 0; i < count; i += every) shown.push(i);
  if (shown[shown.length - 1] !== count - 1) shown.push(count - 1);

  // Two labels on top of each other are worse than one.
  const last = shown[shown.length - 1];
  if (shown.length > 1 && last - shown[shown.length - 2] < every) {
    shown.splice(shown.length - 2, 1);
  }

  return shown;
}

/**
 * The smallest round step that is at least the target.
 *
 * 1, 2, 5, 10, then a hundred of those. The same ladder the axis has
 * always used for its ceiling, applied to the step instead of the top.
 */
function niceStep(target: number): number {
  if (target <= 1) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const normalised = target / magnitude;
  if (normalised <= 1) return magnitude;
  if (normalised <= 2) return 2 * magnitude;
  if (normalised <= 5) return 5 * magnitude;
  return 10 * magnitude;
}

/**
 * How wide a column of labels needs to be.
 *
 * The axis labels are set in the monospaced face at 10px, and the advance
 * width of a monospaced character at that size is 0.6em — six pixels. So
 * the width of the widest label is its length in characters times six, plus
 * a pixel of breathing room.
 *
 * This is why the axis is never a fixed width. "KES 10,000" is ten
 * characters and needs sixty pixels; "0" needs six. A column sized for the
 * smaller one is a column the larger one hangs out of.
 */
export function axisColumnWidth(
  ticks: number[],
  formatValue: (v: number) => string,
): number {
  const longest = ticks.reduce(
    (max, tick) => Math.max(max, formatValue(tick).length),
    1,
  );
  return longest * 6 + 2;
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/** The hairline the bars stand on. */
function Baseline() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-zinc-700/70"
    />
  );
}

/**
 * The gridlines.
 *
 * They are drawn across the plot column rather than behind the whole
 * chart, so a value can be read across to the axis instead of guessed from
 * the height of a bar.
 */
function Gridlines({
  ticks,
  positionOf,
}: {
  ticks: number[];
  positionOf: (tick: number) => number;
}) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {ticks.map((tick) => (
        <div
          key={tick}
          className="absolute inset-x-0 h-px bg-zinc-800/45"
          style={{ top: positionOf(tick) }}
        />
      ))}
    </div>
  );
}

/**
 * The value axis.
 *
 * The labels are absolutely positioned against the plot's own coordinate
 * space, so they cannot drift away from the gridlines they belong to. The
 * caller says where a tick sits, which is the only way to keep a chart and
 * its axis in step when the two are drawn by different code.
 */
function ValueAxis({
  ticks,
  height,
  width,
  positionOf,
  formatValue,
}: {
  ticks: number[];
  height: number;
  width: number;
  positionOf: (tick: number) => number;
  formatValue: (v: number) => string;
}) {
  return (
    <div
      className="relative shrink-0"
      style={{ height, width }}
      aria-hidden="true"
    >
      {ticks.map((tick) => (
        <span
          key={tick}
          className="absolute right-0 -translate-y-1/2 whitespace-nowrap text-[11px] leading-none text-zinc-500"
          style={{ top: positionOf(tick) }}
        >
          {formatValue(tick)}
        </span>
      ))}
    </div>
  );
}

/** Nothing to draw. */
function NoData({ label = "No data" }: { label?: string }) {
  return (
    <div className="flex h-24 items-center justify-center text-xs text-zinc-500">
      {label}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The vertical bar chart
// ---------------------------------------------------------------------------

export function BarChart({
  data,
  height = 160,
  valueKey = "value",
  labelKey = "label",
  formatValue = (v: number) => String(v),
  axisWidth,
  colour = "viridian",
}: {
  data: Array<Record<string, string | number>>;
  height?: number;
  valueKey?: string;
  labelKey?: string;
  formatValue?: (v: number) => string;
  /** A minimum width for the value axis. It grows to fit the labels. */
  axisWidth?: number;
  /** The bar's colour, as a Tailwind gradient pair. */
  colour?: "viridian" | "copper" | "blue";
}) {
  if (data.length === 0) return <NoData />;

  const max = niceCeiling(
    Math.max(...data.map((d) => Number(d[valueKey] ?? 0)), 0),
  );

  // The plot area leaves room for the labels underneath.
  const plotHeight = height - 24;
  const ticks = axisTicks(max);

  // The bars are scaled to the top tick rather than to the raw maximum,
  // so the top of the scale is a round number and the tallest bar does
  // not float a few pixels below the top of the plot.
  const scaleMax = ticks[ticks.length - 1] ?? max;

  const column = Math.max(
    axisWidth ?? 0,
    axisColumnWidth(ticks, formatValue),
  );

  // The figure is written on the bar when there is room for it. Past a
  // dozen bars the numbers collide and the tooltip takes over.
  const showValues = data.length <= 8;

  /** Where a tick sits, measured down from the top of the plot. */
  const positionOf = (tick: number) =>
    plotHeight - (tick / scaleMax) * plotHeight;

  const gradient = {
    viridian: "from-emerald-700 to-emerald-400",
    copper: "from-amber-700 to-amber-400",
    blue: "from-blue-800 to-blue-500",
  }[colour];

  return (
    <div className="w-full">
      <div className="flex gap-2">
        <ValueAxis
          ticks={ticks}
          height={plotHeight}
          width={column}
          positionOf={positionOf}
          formatValue={formatValue}
        />

        <div className="relative min-w-0 flex-1">
          <Gridlines ticks={ticks} positionOf={positionOf} />

          <div
            className="relative flex items-end gap-1"
            style={{ height: plotHeight }}
          >
            {data.map((d, i) => {
              const v = Number(d[valueKey] ?? 0);
              const h = Math.max(2, (v / scaleMax) * plotHeight);
              return (
                <div
                  key={i}
                  tabIndex={0}
                  role="img"
                  aria-label={String(d[labelKey] ?? "Category") + ": " + formatValue(v)}
                  title={String(d[labelKey] ?? "") + ": " + formatValue(v)}
                  className="group relative flex h-full flex-1 items-end justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80"
                >
                  {showValues && (
                    <span
                      className="absolute inset-x-0 text-center text-[11px] text-zinc-400"
                      style={{ bottom: h + 4 }}
                    >
                      {formatValue(v)}
                    </span>
                  )}
                  <div
                    className={`w-full rounded-t-md bg-gradient-to-t ${gradient} shadow-[0_0_18px_-12px_currentColor] transition-[height,opacity,filter] duration-700 ease-out group-hover:brightness-110 group-hover:saturate-125 motion-reduce:transition-none`}
                    style={{ height: h }}
                    title={`${String(d[labelKey] ?? "")}: ${formatValue(v)}`}
                  />
                </div>
              );
            })}
          </div>

          <Baseline />

          {/* Bar labels are thinned for the same reason as the line
              chart's: a bar chart with thirty categories has thirty
              unreadable labels under it. */}
          <div className="mt-2 flex gap-1">
            {data.map((d, i) => {
              const every = Math.max(1, Math.ceil(data.length / 12));
              const show = i % every === 0 || i === data.length - 1;
              return (
                <div
                  key={i}
                  className="flex-1 truncate text-center text-[12px] text-zinc-500"
                >
                  {show ? String(d[labelKey] ?? "") : ""}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The horizontal bar chart
// ---------------------------------------------------------------------------

/**
 * Bars that go across instead of up.
 *
 * This is the chart for categories with long names. A plan called "Business
 * 20 Mbps — 12 Month Prepaid" has no business being a vertical bar with
 * its name truncated to "Business 20…". Laid on its side, the name is
 * written down the margin at full length, the bar carries the figure, and
 * the reader never has to guess which bar was which.
 */
export function HorizontalBarChart({
  data,
  valueKey = "value",
  labelKey = "label",
  formatValue = (v: number) => String(v),
  colour = "viridian",
  labelWidth = 140,
}: {
  data: Array<Record<string, string | number>>;
  valueKey?: string;
  labelKey?: string;
  formatValue?: (v: number) => string;
  colour?: "viridian" | "copper" | "blue";
  /** How much room the names take on the left. */
  labelWidth?: number;
}) {
  if (data.length === 0) return <NoData />;

  const max = Math.max(...data.map((d) => Number(d[valueKey] ?? 0)), 0);
  const scaleMax = max > 0 ? max : 1;

  const gradient = {
    viridian: "from-emerald-700 to-emerald-400",
    copper: "from-amber-700 to-amber-400",
    blue: "from-blue-800 to-blue-500",
  }[colour];

  return (
    <div className="w-full">
      <div className="divide-y divide-zinc-800/70">
        {data.map((d, i) => {
          const v = Number(d[valueKey] ?? 0);
          const pct = (v / scaleMax) * 100;
          return (
            <div
              key={i}
              tabIndex={0}
              role="img"
              aria-label={String(d[labelKey] ?? "") + ": " + formatValue(v)}
              title={String(d[labelKey] ?? "") + ": " + formatValue(v)}
              className="group grid items-center gap-3 rounded-md py-2 outline-none transition-colors hover:bg-white/[0.02] focus-visible:ring-2 focus-visible:ring-emerald-400/80"
              style={{ gridTemplateColumns: `${labelWidth}px minmax(0,1fr)` }}
            >
              <div
                className="truncate text-[12.5px] text-zinc-400"
                title={String(d[labelKey] ?? "")}
              >
                {String(d[labelKey] ?? "")}
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-zinc-800/55 ring-1 ring-inset ring-white/[0.035]">
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${gradient} shadow-[0_0_16px_-10px_currentColor] transition-[width,filter] duration-700 ease-out group-hover:brightness-110 motion-reduce:transition-none`}
                    style={{ width: `${Math.max(pct, v > 0 ? 1.5 : 0)}%` }}
                  />
                </div>
                <span className="w-20 shrink-0 text-right text-[12.5px] font-semibold tabular text-zinc-300">
                  {formatValue(v)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The line chart
// ---------------------------------------------------------------------------

/**
 * A SMOOTH path through the points.
 *
 * The straight-line polyline this chart used to draw is honest but it reads
 * as a sawtooth: network traffic does not step, it breathes, and a chart that
 * draws traffic as a staircase makes the reader see a step that is not in the
 * data.
 *
 * So the line is drawn as a monotone cubic — a Catmull-Rom spline whose
 * control points are pulled back so the curve cannot overshoot. That matters
 * here more than it would in a drawing: an overshooting spline through a
 * throughput series can dip BELOW zero between two positive samples, and a
 * chart that shows negative traffic is a chart that is lying. The monotone
 * construction makes that impossible.
 *
 * The control points are computed in the SVG's own coordinate space (0..600),
 * so the curve is the same shape whatever the panel is stretched to.
 */
export function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M${points[0]!.x.toFixed(1)},${points[0]!.y.toFixed(1)}`;
  if (points.length === 2) {
    return `M${points[0]!.x.toFixed(1)},${points[0]!.y.toFixed(1)} L${points[1]!.x.toFixed(1)},${points[1]!.y.toFixed(1)}`;
  }

  // Tangents, per the monotone construction: a tangent is the average of the
  // neighbouring secants, and is set to zero where the slope changes sign.
  // Zeroing it there is what stops the curve from overshooting a peak.
  const tangents: number[] = new Array(points.length).fill(0);

  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1]!.x - points[i]!.x;
    const dy = points[i + 1]!.y - points[i]!.y;
    const slope = dx === 0 ? 0 : dy / dx;

    if (i === 0) {
      tangents[i] = slope;
    } else {
      const prevDx = points[i]!.x - points[i - 1]!.x;
      const prevDy = points[i]!.y - points[i - 1]!.y;
      const prevSlope = prevDx === 0 ? 0 : prevDy / prevDx;

      if (prevSlope === 0 || slope === 0 || prevSlope * slope < 0) {
        tangents[i] = 0;
      } else {
        // The harmonic mean of the two slopes: it keeps the curve from
        // bulging at a change of direction, which is the same property the
        // monotone construction is there to guarantee.
        tangents[i] =
          (2 * prevSlope * slope) / (prevSlope + slope);
      }
    }
  }
  tangents[points.length - 1] =
    points.length > 1
      ? (points[points.length - 1]!.y - points[points.length - 2]!.y) /
        (points[points.length - 1]!.x - points[points.length - 2]!.x)
      : 0;

  let d = `M${points[0]!.x.toFixed(1)},${points[0]!.y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const dx = (p1.x - p0.x) / 3;
    d +=
      ` C${(p0.x + dx).toFixed(1)},${(p0.y + tangents[i]! * dx).toFixed(1)}` +
      ` ${(p1.x - dx).toFixed(1)},${(p1.y - tangents[i + 1]! * dx).toFixed(1)}` +
      ` ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
}

export function LineChart({
  data,
  height = 160,
  labelKey = "label",
  series,
  formatValue = (v: number) => String(v),
  axisWidth,
}: {
  data: Array<Record<string, string | number>>;
  height?: number;
  labelKey?: string;
  series: Array<{ key: string; color: string; label: string }>;
  formatValue?: (v: number) => string;
  /** A minimum width for the value axis. It grows to fit the labels. */
  axisWidth?: number;
}) {
  if (data.length === 0) return <NoData />;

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
  const min = rawMin < 0 ? rawMin : 0;

  // A scale that starts at zero is rounded to whole steps, and the chart
  // is scaled to the top tick. A scale that crosses zero keeps its real
  // maximum, because there the top tick has to sit where the data is.
  const baseMax = rawMin < 0 ? rawMax : niceCeiling(rawMax);
  const ticks = axisTicks(baseMax);
  const max = rawMin < 0 ? baseMax : (ticks[ticks.length - 1] ?? baseMax);

  const range = max - min || 1;
  const baseline = plotHeight - padBottom;
  const usable = plotHeight - padTop - padBottom;
  const yFor = (v: number) => baseline - ((v - min) / range) * usable;

  const column = Math.max(axisWidth ?? 0, axisColumnWidth(ticks, formatValue));

  /** The x of a point, as a fraction of the width. */
  const xFor = (i: number) =>
    data.length > 1 ? (i / (data.length - 1)) * 100 : 50;

  return (
    <div className="w-full">
      <div className="flex gap-2">
        <ValueAxis
          ticks={ticks}
          height={plotHeight}
          width={column}
          positionOf={yFor}
          formatValue={formatValue}
        />

        <div className="min-w-0 flex-1">
          {/* The gridlines and the area fill. The SVG is stretched
              horizontally to fill the panel, so its x scale is not the
              panel's — which is why the points are drawn in HTML below,
              where they stay round. */}
          <div className="relative">
            <svg
              viewBox={`0 0 600 ${plotHeight}`}
              className="w-full"
              style={{ height: plotHeight }}
              role="img"
              aria-label="Trend chart"
              preserveAspectRatio="none"
            >
              {/* The zero line, when the scale crosses zero. It is drawn
                  solid, because zero is a fact about the data rather than
                  a step on the scale. */}
              {min < 0 ? (
                <line
                  x1={0}
                  y1={yFor(0)}
                  x2={600}
                  y2={yFor(0)}
                  stroke="currentColor"
                  className="text-zinc-600"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}

              {/* The gridlines. */}
              {ticks.map((tick) => (
                <line
                  key={tick}
                  x1={0}
                  y1={yFor(tick)}
                  x2={600}
                  y2={yFor(tick)}
                  stroke="currentColor"
                  className="text-zinc-800/75"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}

              {/* The area under each line. A line on its own is a wire; a
                  line with a body under it is a quantity. */}
              {series.map((s) => {
                const points = data.map((d, i) => {
                  const v = Number(d[s.key] ?? 0);
                  const x = data.length > 1 ? (i / (data.length - 1)) * 600 : 0;
                  return { x, y: yFor(v) };
                });
                if (points.length === 0) return null;
                const area = `${smoothPath(points)} L600,${baseline} L0,${baseline} Z`;
                const id = `fill-${s.key}`;
                return (
                  <g key={`area-${s.key}`}>
                    <defs>
                      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={s.color} stopOpacity="0.22" />
                        <stop offset="100%" stopColor={s.color} stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <path d={area} fill={`url(#${id})`} />
                  </g>
                );
              })}

              {series.map((s) => {
                const points = data.map((d, i) => {
                  const v = Number(d[s.key] ?? 0);
                  const x = data.length > 1 ? (i / (data.length - 1)) * 600 : 0;
                  return { x, y: yFor(v) };
                });
                if (points.length === 0) return null;
                return (
                  <path
                    key={s.key}
                    d={smoothPath(points)}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2.25}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </svg>

            {/* The points, in HTML, so they stay round. The SVG is
                stretched to fill the panel, so a circle drawn in it would
                be an ellipse. The vertical positions still map one to
                one, because the SVG's height in pixels is the same
                number as its height in the view box. */}
            <div className="absolute inset-0">
              {series.map((s) =>
                data.map((d, i) => {
                  const v = Number(d[s.key] ?? 0);
                  const isLast = i === data.length - 1;
                  const pointLabel = String(d[labelKey] ?? "");
                  return (
                    <span
                      key={`${s.key}-${i}`}
                      tabIndex={0}
                      role="img"
                      aria-label={pointLabel + ", " + s.label + ": " + formatValue(v)}
                      title={pointLabel + " — " + s.label + ": " + formatValue(v)}
                      className="group absolute z-10 rounded-full ring-2 ring-zinc-900 outline-none transition-transform duration-150 hover:scale-150 focus-visible:scale-150 focus-visible:ring-2 focus-visible:ring-emerald-300 motion-reduce:transition-none"
                      style={{
                        left: `${xFor(i)}%`,
                        top: yFor(v),
                        width: isLast ? 9 : 6,
                        height: isLast ? 9 : 6,
                        marginLeft: isLast ? -4.5 : -3,
                        marginTop: isLast ? -4.5 : -3,
                        backgroundColor: s.color,
                      }}
                    >
                      <title>{`${s.label}: ${formatValue(v)}`}</title>
                    </span>
                  );
                }),
              )}
            </div>
          </div>

          {/* The labels under the axis.
              Thirty days of labels do not fit under a chart, and a row of
              truncated labels is worse than no labels at all: every one of
              them says half of what it meant to say. So the labels are
              thinned to what fits, and every point keeps its own label in
              the tooltip above it. */}
          <div className="relative mt-1 h-[14px]">
            {axisLabels(data.length).map((i) => {
              const d = data[i];
              if (!d) return null;
              return (
                <span
                  key={i}
                  className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-[10px] text-zinc-500"
                  style={{ left: `${xFor(i)}%` }}
                >
                  {String(d[labelKey] ?? "")}
                </span>
              );
            })}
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

// ---------------------------------------------------------------------------
// The distribution strip
// ---------------------------------------------------------------------------

/**
 * A distribution, drawn as a strip.
 *
 * A donut is the wrong shape for three or four numbers. The reader has to
 * compare the angles, and angles are hard to compare. A strip puts the
 * numbers side by side, and the size of each part is read the same way a
 * length is read — which is the one way people are good at.
 *
 * So: a segment per category, in proportion, with the figure written
 * underneath. The same data as the donut, in a shape that can be read at
 * a glance.
 */
export function MixStrip({
  data,
  height = 14,
}: {
  data: Array<{ label: string; value: number; color: string }>;
  height?: number;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) return <NoData label="Nothing to distribute" />;

  const present = data.filter((d) => d.value > 0);

  return (
    <div className="w-full">
      <div className="flex w-full overflow-hidden rounded-full bg-zinc-800/60" style={{ height }}>
        {present.map((d) => (
          <div
            key={d.label}
            className="h-full transition-[width,opacity] duration-700 ease-out hover:opacity-90 motion-reduce:transition-none"
            style={{
              width: `${(d.value / total) * 100}%`,
              backgroundColor: d.color,
            }}
            title={`${d.label}: ${d.value}`}
          />
        ))}
      </div>

      <dl className="mt-4 space-y-2.5">
        {data.map((d) => (
          <div key={d.label} className="flex items-center gap-2.5 text-[12.5px]">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: d.color }}
            />
            <dt className="min-w-0 flex-1 truncate text-zinc-400">{d.label}</dt>
            <dd className="shrink-0 text-[13px] font-semibold tabular text-zinc-200">{d.value}</dd>
            <dd className="w-12 shrink-0 text-right text-[12px] tabular text-zinc-500">
              {total > 0 ? Math.round((d.value / total) * 100) : 0}%
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The old donut, kept for anything that still asks for one.
 *
 * It is the mix strip's predecessor and it is worse: the reader compares
 * angles instead of lengths. New code should use `MixStrip`.
 */
export function DonutChart({
  data,
  size = 150,
}: {
  data: Array<{ label: string; value: number; color: string }>;
  size?: number;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) return <NoData label="Nothing to distribute" />;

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
            stroke="currentColor"
            className="text-zinc-800"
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
                strokeLinecap="round"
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
            <span className="text-[12.5px] font-semibold tabular text-zinc-300">{d.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
