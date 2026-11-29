"use client";

/**
 * THE RING.
 *
 * A gauge that draws itself and a light that travels around it.
 *
 * This is the one instrument on the page, and it is here because the claim
 * it makes is the product's whole claim: the ledger cannot be wrong. The
 * number in the middle is not a metric scraped from a dashboard — it is
 * the one guarantee the database enforces, shown as the shape of that
 * guarantee.
 *
 * WHY A RING AND NOT A BAR
 *
 * A bar is a proportion of something. A ring is a closure — it comes
 * back to where it started, which is exactly what a balanced journal
 * does. The metaphor is doing the work, so the shape has to earn it.
 *
 * THE TRAVELLING DOT
 *
 * It is a rotating wrapper with a dot at the top, not a particle on a
 * path. A rotation is one compositor-friendly transform, which means the
 * dot never costs a layout pass and never jitters on a phone.
 *
 * THE DRAW
 *
 * `pathLength="100"` normalises the circle's geometry, so the dash maths
 * is the same at any radius and the component takes a `size` prop
 * without a second set of constants.
 */
export function MetricRing({
  value,
  label,
  detail,
  size = 260,
  duration = 3.4,
  className = "",
}: {
  value: string;
  label: string;
  detail?: string;
  size?: number;
  /** Seconds for the light to travel once around. */
  duration?: number;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`} style={{ width: size, height: size }}>
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        className="block -rotate-90"
        role="img"
        aria-label={`${value} — ${label}`}
      >
        {/* The track. */}
        <circle
          cx="50"
          cy="50"
          r="46"
          fill="none"
          stroke="rgb(43 50 62)"
          strokeWidth="1"
        />
        {/* The measure, drawn on. */}
        <circle
          cx="50"
          cy="50"
          r="46"
          fill="none"
          stroke="rgb(59 224 164)"
          strokeWidth="1.75"
          strokeLinecap="round"
          pathLength="100"
          strokeDasharray="100"
          className="ring-draw"
          style={{ ["--ring-duration" as string]: `${duration}s` }}
        />
      </svg>

      {/* The light travelling the ring. */}
      <div
        className="pointer-events-none absolute inset-0 motion-safe:animate-[spin_var(--ring-duration)_linear_infinite]"
        style={{ ["--ring-duration" as string]: `${duration}s` }}
        aria-hidden="true"
      >
        <span className="absolute left-1/2 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-site-accent shadow-[0_0_14px_2px_rgba(59,224,164,.75)]" />
      </div>

      {/* The number. */}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-[clamp(2.2rem,7vw,3.4rem)] font-medium leading-none tracking-tight text-site-ink tabular">
          {value}
        </span>
        {label && (
          <span className="site-label mt-3 text-center text-site-faint">{label}</span>
        )}
      </div>

      {detail && (
        <p className="mt-5 max-w-[34ch] text-center text-[14px] leading-relaxed text-site-muted">
          {detail}
        </p>
      )}
    </div>
  );
}
