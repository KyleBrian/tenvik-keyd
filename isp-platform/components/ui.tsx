/**
 * UI kit.
 *
 * Deliberately small and internal rather than a large third-party component
 * library. One source of styling means the dashboard cannot drift into two
 * visual systems, and every control is one file away from being adjusted.
 */

import Link from "next/link";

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
      className={`rounded-xl border border-zinc-800 bg-zinc-900/40 ${className}`}
    >
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-zinc-800 px-5 py-3.5">
          <div>
            {title && (
              <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
            )}
            {description && (
              <p className="mt-0.5 text-xs text-zinc-500">{description}</p>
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
    neutral: "text-zinc-100",
    good: "text-emerald-400",
    bad: "text-rose-400",
    warn: "text-amber-400",
  }[tone];

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3">
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">
        {label}
      </div>
      <div className={`mt-1.5 font-mono text-xl ${toneClass}`}>{value}</div>
      {hint && <div className="mt-1 text-[11px] text-zinc-600">{hint}</div>}
    </div>
  );
}

const BADGE_TONES: Record<string, string> = {
  active: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  success: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  paid: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  resolved: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  unused: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  pending: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  grace: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  open: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  in_progress: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  trial: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  suspended: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  failed: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  expired: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  terminated: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  overdue: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  cancelled: "bg-zinc-500/10 text-zinc-500 border-zinc-500/20",
  reversed: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  unknown: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  admin: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  manager: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  technician: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  accountant: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  viewer: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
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
          <tr className="border-b border-zinc-800 text-left text-[11px] uppercase tracking-wide text-zinc-500">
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

export function EmptyState({
  message,
  action,
}: {
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <p className="text-sm text-zinc-500">{message}</p>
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
    primary: "bg-emerald-600 text-white hover:bg-emerald-500",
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
  placeholder,
  required,
  hint,
  className = "",
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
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
        defaultValue={defaultValue}
        placeholder={placeholder}
        required={required}
        className={`w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-600/60 ${className}`}
      />
      {hint && <span className="mt-1 block text-[11px] text-zinc-600">{hint}</span>}
    </label>
  );
}

export function Select({
  label,
  name,
  options,
  defaultValue,
  required,
  className = "",
}: {
  label: string;
  name: string;
  options: Array<{ value: string; label: string }>;
  defaultValue?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-400">{label}</span>
      <select
        name={name}
        defaultValue={defaultValue}
        required={required}
        className={`w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-600/60 ${className}`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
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
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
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
      className={`block rounded-lg px-3 py-1.5 text-sm transition-colors ${
        active
          ? "bg-zinc-800 font-medium text-zinc-50"
          : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-100"
      }`}
    >
      {children}
    </Link>
  );
}
