/**
 * The customer portal's UI kit.
 *
 * WHY THIS EXISTS ALONGSIDE components/ui.tsx
 *
 * The staff console is dark, on purpose — it is a screen somebody stares at
 * for eight hours while they work. The customer portal is the opposite: a
 * subscriber opens it on their phone, once a month, to look at a bill.
 *
 * They are not the same surface and they should not look the same. So the
 * portal gets its own kit rather than a `tone` prop threaded through the
 * console's.
 *
 * THE CONSOLE KIT DOES NOT CHANGE
 *
 * It is the operator's screen. Every class in it is deliberate, and a
 * customer-facing refresh must not reach into it.
 *
 * The components here are the same shapes as the console's — Card, Stat,
 * Badge, Table, PageHeader, EmptyState, Button — so a portal page reads the
 * same as it did before and only the colours changed.
 */

export function Card({
  title,
  description,
  action,
  children,
  className = "",
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-panel border border-hair bg-paper ${className}`}
    >
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-hair px-5 py-3.5">
          <div>
            {title && (
              <h2 className="text-sm font-semibold text-ink">{title}</h2>
            )}
            {description && (
              <p className="mt-0.5 text-xs text-ink-muted">{description}</p>
            )}
          </div>
          {action}
        </header>
      )}
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "neutral" | "good" | "bad" | "warn";
}) {
  const toneClass = {
    neutral: "text-ink",
    good: "text-emerald-600",
    bad: "text-rose-600",
    warn: "text-amber-600",
  }[tone];

  return (
    <div className="rounded-panel border border-hair bg-paper px-4 py-3">
      <div className="text-[11px] uppercase tracking-wide text-ink-muted">
        {label}
      </div>
      <div className={`mt-1.5 font-mono text-xl ${toneClass}`}>{value}</div>
      {hint && <div className="mt-1 text-[11px] text-ink-faint">{hint}</div>}
    </div>
  );
}

const BADGE_TONES: Record<string, string> = {
  active: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25",
  success: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25",
  paid: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25",
  resolved: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25",
  unused: "bg-ink/5 text-ink-muted border-ink/15",
  pending: "bg-amber-500/10 text-amber-700 border-amber-500/25",
  grace: "bg-amber-500/10 text-amber-700 border-amber-500/25",
  open: "bg-amber-500/10 text-amber-700 border-amber-500/25",
  in_progress: "bg-amber-500/10 text-amber-700 border-amber-500/25",
  trial: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25",
  suspended: "bg-rose-500/10 text-rose-700 border-rose-500/25",
  failed: "bg-rose-500/10 text-rose-700 border-rose-500/25",
  expired: "bg-rose-500/10 text-rose-700 border-rose-500/25",
  terminated: "bg-rose-500/10 text-rose-700 border-rose-500/25",
  overdue: "bg-rose-500/10 text-rose-700 border-rose-500/25",
  cancelled: "bg-ink/5 text-ink-muted border-ink/15",
  reversed: "bg-purple-500/10 text-purple-700 border-purple-500/25",
  unknown: "bg-purple-500/10 text-purple-700 border-purple-500/25",
};

export function Badge({ value, children }: { value: string; children?: React.ReactNode }) {
  const tone =
    BADGE_TONES[value] ?? "bg-ink/5 text-ink-muted border-ink/15";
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
          <tr className="border-b border-hair text-left text-[11px] uppercase tracking-wide text-ink-muted">
            {headers.map((h) => (
              <th key={h} className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-hair">{children}</tbody>
      </table>
      {empty ? <EmptyState message={empty} /> : null}
    </div>
  );
}

export function EmptyState({
  message,
  action,
}: {
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <p className="text-sm text-ink-muted">{message}</p>
      {action}
    </div>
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
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-ink-muted">{description}</p>
        )}
      </div>
      {action}
    </header>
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
    primary: "bg-viridian text-white hover:bg-viridian-dark",
    secondary: "border border-hair bg-paper text-ink hover:bg-bone",
    danger: "bg-rose-600 text-white hover:bg-rose-500",
    ghost: "text-ink-muted hover:text-ink hover:bg-bone",
  };
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-panel px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
