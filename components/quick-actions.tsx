import Link from "next/link";
import {
  HistoryIcon,
  InvoiceIcon,
  PhoneRequestIcon,
  RecordPaymentIcon,
} from "@/components/icons";

/**
 * The four things an operator reaches for every day.
 *
 * The dashboard already answers "how is the business"; this is the row that
 * answers "and now what do I do". Each tile is a link with a coloured icon
 * well, because the icon is what the reader finds before the label: the
 * bill, the clock, the money going in, the phone.
 */

const ACTIONS = [
  {
    href: "/dashboard/invoices",
    label: "View invoices",
    hint: "Every bill raised, and what is still open",
    icon: InvoiceIcon,
    tone: "text-emerald-300",
    well: "bg-emerald-500/10 ring-emerald-500/25 group-hover:bg-emerald-500/20 group-hover:ring-emerald-400/50",
    rule: "group-hover:border-emerald-500/40",
  },
  {
    href: "/dashboard/payments",
    label: "Payment history",
    hint: "Attempts, receipts and reconciliation",
    icon: HistoryIcon,
    tone: "text-teal-300",
    well: "bg-teal-500/10 ring-teal-500/25 group-hover:bg-teal-500/20 group-hover:ring-teal-400/50",
    rule: "group-hover:border-teal-500/40",
  },
  {
    href: "/dashboard/payments/collect?mode=record",
    label: "Record a payment",
    hint: "Cash, bank or a receipt you were given",
    icon: RecordPaymentIcon,
    tone: "text-amber-300",
    well: "bg-amber-500/10 ring-amber-500/25 group-hover:bg-amber-500/20 group-hover:ring-amber-400/50",
    rule: "group-hover:border-amber-500/40",
  },
  {
    href: "/dashboard/payments/collect?mode=request",
    label: "Send M-Pesa request",
    hint: "A prompt on the customer's phone",
    icon: PhoneRequestIcon,
    tone: "text-lime-300",
    well: "bg-lime-500/10 ring-lime-500/25 group-hover:bg-lime-500/20 group-hover:ring-lime-400/50",
    rule: "group-hover:border-lime-500/40",
  },
] as const;

export function QuickActions() {
  return (
    <nav aria-label="Quick actions" className="mb-6">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[10px] font-semibold uppercase tracking-[.2em] text-zinc-500">
          Quick checks
        </h2>
        <Link
          href="/dashboard/payments/collect"
          className="text-[11.5px] text-zinc-500 transition hover:text-emerald-400"
        >
          Take a payment →
        </Link>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {ACTIONS.map((action) => {
          const Icon = action.icon;
          return (
            <li key={action.href}>
              <Link
                href={action.href}
                className={`group flex h-full items-start gap-3 rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-3 transition-colors hover:bg-zinc-900/70 ${action.rule}`}
              >
                <span
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ring-1 transition-colors ${action.well} ${action.tone}`}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-zinc-100">
                    {action.label}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-snug text-zinc-500">
                    {action.hint}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
