/**
 * Charts.
 *
 * Hand-rolled SVG rather than a charting library. The shapes needed here are
 * a bar chart, a line chart and a donut — all trivial in SVG — and this way
 * there is no client-side charting bundle, the charts render on the server,
 * and the styling stays consistent with the rest of the UI kit.
 */

export function BarChart({
  data,
  height = 160,
  valueKey = "value",
  labelKey = "label",
  formatValue = (v: number) => String(v),
}: {
  data: Array<Record<string, string | number>>;
  height?: number;
  valueKey?: string;
  labelKey?: string;
  formatValue?: (v: number) => string;
}) {
  if (data.length === 0) {
    return <div className="py-8 text-center text-xs text-zinc-600">No data</div>;
  }

  const max = Math.max(...data.map((d) => Number(d[valueKey] ?? 0)), 1);
  const barWidth = 100 / data.length;

  return (
    <div className="w-full">
      <div className="flex items-end gap-1" style={{ height }}>
        {data.map((d, i) => {
          const v = Number(d[valueKey] ?? 0);
          const h = Math.max(2, (v / max) * (height - 24));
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
  );
}

export function LineChart({
  data,
  height = 160,
  labelKey = "label",
  series,
}: {
  data: Array<Record<string, string | number>>;
  height?: number;
  labelKey?: string;
  series: Array<{ key: string; color: string; label: string }>;
}) {
  if (data.length === 0) {
    return <div className="py-8 text-center text-xs text-zinc-600">No data</div>;
  }

  const width = 600;
  const padX = 8;
  const padTop = 10;
  const padBottom = 22;
  const plotH = height - padTop - padBottom;

  const allValues = data.flatMap((d) =>
    series.map((s) => Number(d[s.key] ?? 0)),
  );
  const max = Math.max(...allValues, 1);
  const min = Math.min(...allValues, 0);

  const range = max - min || 1;
  const stepX = data.length > 1 ? (width - padX * 2) / (data.length - 1) : 0;

  const points = (key: string) =>
    data
      .map((d, i) => {
        const v = Number(d[key] ?? 0);
        const x = padX + i * stepX;
        const y = padTop + plotH - ((v - min) / range) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

  const zeroY = padTop + plotH - ((0 - min) / range) * plotH;

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        role="img"
        aria-label="Trend chart"
      >
        <line
          x1={padX}
          y1={zeroY}
          x2={width - padX}
          y2={zeroY}
          stroke="#2A323C"
          strokeWidth={1}
        />
        {series.map((s) => (
          <polyline
            key={s.key}
            points={points(s.key)}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {series.map((s) =>
          data.map((d, i) => {
            const v = Number(d[s.key] ?? 0);
            const x = padX + i * stepX;
            const y = padTop + plotH - ((v - min) / range) * plotH;
            return (
              <circle
                key={`${s.key}-${i}`}
                cx={x}
                cy={y}
                r={2.5}
                fill={s.color}
              >
                <title>{`${s.label}: ${v}`}</title>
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
      <div className="mt-2 flex gap-4">
        {series.map((s) => (
          <div key={s.key} className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: s.color }}
            />
            {s.label}
          </div>
        ))}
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
    return <div className="py-8 text-center text-xs text-zinc-600">No data</div>;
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
            stroke="#181F27"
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
          <div key={d.label} className="flex items-center gap-2 text-xs">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: d.color }}
            />
            <span className="text-zinc-400">{d.label}</span>
            <span className="font-mono text-zinc-200">{d.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
